# Run the tests locally

Goal: run the test suite against a real Mosquitto broker.

1. Use Node 24 or later and install dependencies:

   ```sh
   npm install
   ```

2. Start the broker (Docker Compose, project `seneca-mqtt-transport`,
   container `seneca-mqtt-transport-mosquitto`, image
   `eclipse-mosquitto:2.1-alpine`, host port 11884):

   ```sh
   npm run services:up
   ```

   The broker uses [`test/mosquitto/mosquitto.conf`](../../test/mosquitto/mosquitto.conf),
   which allows anonymous clients.

3. Run the tests. `npm test` compiles the tests with `src/` into
   `dist-test/` (`tsc -p test`) and runs them on the Node.js test runner
   (`node:test`, with `node:assert/strict`), with a coverage report of
   `src/`. It does not start Docker. Run the tests whose names match a
   pattern with `TEST_PATTERN='broker' npm run test-some`.

   ```sh
   npm test
   ```

4. To test against another broker, set:

   | Variable | Default |
   | -------- | ------- |
   | `SENECA_TEST_MQTT_HOST` | `127.0.0.1` |
   | `SENECA_TEST_MQTT_PORT` | `11884` |

   ```sh
   SENECA_TEST_MQTT_HOST=10.0.0.5 SENECA_TEST_MQTT_PORT=1883 npm test
   ```

5. Stop the broker and remove its volumes:

   ```sh
   npm run services:down
   ```

In GitHub Actions the same broker runs as a service container; see
[`.patches/README.md`](../../.patches/README.md).
