/* Copyright © 2022-2026 Seneca Project Contributors, MIT License. */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import Seneca from 'seneca'
import { connect, MqttClient } from 'mqtt'

import MqttTransportDoc from '../src/MqttTransportDoc'
import MqttTransport from '../src/MqttTransport'

// Broker started by `npm run services:up` (docker-compose.yml) or by the
// CI service container. Override with SENECA_TEST_MQTT_HOST/PORT.
const MQTT_HOST = process.env.SENECA_TEST_MQTT_HOST || '127.0.0.1'
const MQTT_PORT = process.env.SENECA_TEST_MQTT_PORT || '11884'
const BROKER_URL = `mqtt://${MQTT_HOST}:${MQTT_PORT}`

function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const iv = setInterval(() => {
      if (check()) {
        clearInterval(iv)
        resolve()
      } else if (ms < Date.now() - start) {
        clearInterval(iv)
        reject(new Error('timeout'))
      }
    }, 20)
  })
}

function ready(seneca: any): Promise<void> {
  return new Promise((resolve) => seneca.ready(resolve))
}

function close(seneca: any): Promise<void> {
  return new Promise((resolve) => seneca.close(resolve))
}

// Run the broker test on the core transport/utils export, and with
// @seneca/transport loaded first, which replaces that export.
const setups: [string, (seneca: any) => any][] = [
  ['core transport/utils', (seneca: any) => seneca],
  [
    '@seneca/transport loaded first',
    (seneca: any) => seneca.use('@seneca/transport'),
  ],
]

describe('mqtt-transport', () => {
  test('happy', async () => {
    assert.notEqual(MqttTransportDoc, undefined)

    // connect.opts is passed to mqtt.connect() as is, so options that the
    // defaults do not name, such as clientId and keepalive, are accepted.
    // No topics: the plugin ends the connection once it is made. No retry,
    // so the test also passes without a broker.
    const opts = {
      clientId: 'happy-' + Date.now(),
      keepalive: 30,
      reconnectPeriod: 0,
    }
    const seneca = Seneca({ legacy: false })
      .test()
      .use(MqttTransport, {
        connect: { brokerUrl: BROKER_URL, opts },
      })
    await ready(seneca)

    const plugin = seneca.find_plugin('MqttTransport')
    assert.ok(plugin)
    assert.deepEqual(plugin.options.connect, { brokerUrl: BROKER_URL, opts })
    assert.deepEqual(plugin.options.topic, {})

    await close(seneca)
  })

  test('rejects unknown options', async () => {
    const errs: any[] = []
    const seneca = Seneca({ legacy: false, debug: { undead: true } }).test(
      (err: any) => errs.push(err),
      'silent',
    )
    seneca.use(MqttTransport, { connect: { brokerUrl: BROKER_URL }, bad: 1 })
    await ready(seneca)
    assert.equal(errs[0]?.code, 'invalid_plugin_option')
    await close(seneca)
  })

  test('needs the core transport/utils helpers', async () => {
    const errs: any[] = []
    const seneca = Seneca({ legacy: false, debug: { undead: true } }).test(
      (err: any) => errs.push(err),
      'silent',
    )

    // Stands in for seneca-transport 8, whose transport/utils export lacks
    // internalize_msg.
    seneca.use(function transport() {
      return { exportmap: { utils: {} } }
    })
    seneca.use(MqttTransport, {
      connect: { brokerUrl: BROKER_URL, opts: { reconnectPeriod: 0 } },
    })
    await ready(seneca)

    assert.equal(errs[0]?.code, 'plugin_define_failed')
    assert.match(errs[0]?.message, /@seneca\/transport 9/)
    await close(seneca)
  })

  for (const [label, first] of setups) {
    test(`broker-roundtrip (${label})`, async () => {
      const id = Date.now() + '-' + Math.random().toString(36).slice(2)
      const seen: any[] = []

      const seneca = first(Seneca({ legacy: false }).test())
        .use(MqttTransport, {
          connect: { brokerUrl: BROKER_URL, opts: { clientId: 'rt-' + id } },
          topic: {
            [`test/${id}/sum/#`]: {
              qos: 1,
              external: true,
              msg: 'type:mqtt,role:transport,cmd:sum',
            },
            [`test/${id}/log`]: {
              qos: 1,
              external: false,
              msg: 'type:mqtt,role:transport,cmd:log',
            },
          },
        })
        .message('type:mqtt,role:transport,cmd:sum', async function (msg: any) {
          const json = JSON.parse(msg.payload.toString())
          seen.push({ topic: msg.topic, sum: json.x + json.y })
          return { ok: true }
        })

      await ready(seneca)

      const received: any[] = []
      const ext: MqttClient = connect(BROKER_URL)
      await new Promise((resolve) => ext.on('connect', resolve))
      ext.on('message', (topic, payload) =>
        received.push({ topic, json: JSON.parse(payload.toString()) }),
      )
      await ext.subscribeAsync(`test/${id}/log`, { qos: 1 })

      // The plugin declares its internal message once connected.
      await waitFor(() => seneca.has('type:mqtt,role:transport,cmd:log'))

      // Seneca -> broker
      const out = await seneca.post('type:mqtt,role:transport,cmd:log', {
        topic: `test/${id}/log`,
        json: { x: 1 },
      })
      assert.partialDeepStrictEqual(out, { ok: true, sent: true })
      assert.deepEqual(out.json, { x: 1 })
      await waitFor(() => 0 < received.length)
      assert.deepEqual(received[0], { topic: `test/${id}/log`, json: { x: 1 } })

      // Undeclared topic
      const bad = await seneca.post('type:mqtt,role:transport,cmd:log', {
        topic: `test/${id}/nope`,
        json: {},
      })
      assert.partialDeepStrictEqual(bad, {
        ok: false,
        err: 'topic-not-declared',
      })

      // Broker -> Seneca (retry until the plugin subscription is active)
      const pub = setInterval(
        () => ext.publish(`test/${id}/sum/a`, JSON.stringify({ x: 2, y: 3 })),
        100,
      )
      try {
        await waitFor(() => 0 < seen.length)
      } finally {
        clearInterval(pub)
      }
      assert.deepEqual(seen[0], { topic: `test/${id}/sum/a`, sum: 5 })

      await ext.endAsync()
      await close(seneca)
    })
  }
})
