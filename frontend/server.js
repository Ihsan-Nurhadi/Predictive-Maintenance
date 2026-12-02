const fs = require("fs");
const http = require("http");
const path = require("path");

const dotenv = require("dotenv");
const express = require("express");
const { createProxyMiddleware } = require("http-proxy-middleware");
const mqtt = require("mqtt");
const { Server } = require("socket.io");

// Load .env from frontend/ or project root
dotenv.config({ path: path.join(__dirname, ".env") });
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const PORT = parseInt(process.env.PORT || "3000", 10);
const DJANGO_API_URL = process.env.DJANGO_API_URL || "http://127.0.0.1:8000";
const MQTT_ENABLED = (process.env.MQTT_ENABLED || "true").toLowerCase() !== "false";

const UNITS_CONFIG_PATH =
  process.env.UNITS_CONFIG_PATH || path.join(__dirname, "..", "units.config.json");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
});

// Proxy /api/* to Django REST API
app.use(
  createProxyMiddleware({
    target: DJANGO_API_URL,
    changeOrigin: true,
    pathFilter: "/api",
    on: {
      error: (err, req, res) => {
        console.error("[Proxy Error]", err.message);
        if (!res.headersSent) {
          res.status(502).json({ error: "Backend API unavailable" });
        }
      },
    },
  })
);

// Serve centralized units configuration
app.get("/config/units", (req, res) => {
  try {
    const raw = fs.readFileSync(UNITS_CONFIG_PATH, "utf-8");
    res.type("application/json").send(raw);
  } catch (err) {
    console.error("[Units Config Error]", err.message);
    res.status(500).json({ error: "Unable to read units.config.json" });
  }
});

// Dynamic MQTT connection manager
let mqttConnected = false;
let activeMqttClient = null;
let activeConfig = {
  enabled: MQTT_ENABLED,
  host: process.env.MQTT_HOST || "127.0.0.1",
  port: parseInt(process.env.MQTT_PORT || "1883", 10),
  username: process.env.MQTT_USERNAME || "",
  password: process.env.MQTT_PASSWORD || "",
  topic: "factory/motor/+/telemetry",
};

function connectMqttWithConfig(cfg) {
  if (activeMqttClient) {
    try {
      activeMqttClient.end(true);
    } catch {
      // ignore cleanup error
    }
    activeMqttClient = null;
  }

  activeConfig = { ...activeConfig, ...cfg };
  mqttConnected = false;
  io.emit("mqtt:connection", { connected: false });

  if (!activeConfig.enabled) {
    console.log("[MQTT] Disabled. Running in API/Demo mode.");
    return;
  }

  const mqttUrl = `mqtt://${activeConfig.host}:${activeConfig.port}`;
  const mqttOptions = {
    clientId: `express-relay-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
  };
  if (activeConfig.username) {
    mqttOptions.username = activeConfig.username;
    mqttOptions.password = activeConfig.password || "";
  }

  const client = mqtt.connect(mqttUrl, mqttOptions);
  activeMqttClient = client;

  const telemetryTopic = activeConfig.topic || "factory/motor/+/telemetry";

  client.on("connect", () => {
    mqttConnected = true;
    console.log(`[MQTT] Connected to ${mqttUrl} (topic=${telemetryTopic})`);
    client.subscribe(telemetryTopic, { qos: 1 }, (err) => {
      if (err) {
        console.error(`[MQTT] Subscribe error (${telemetryTopic}):`, err.message);
      } else {
        console.log("[MQTT] Subscribed to telemetry:", telemetryTopic);
      }
    });
    if (telemetryTopic !== "factory/motor/+/status") {
      client.subscribe("factory/motor/+/status", { qos: 1 }, (err) => {
        if (err) {
          console.warn("[MQTT] Optional status topic subscribe failed:", err.message);
        }
      });
    }
    io.emit("mqtt:connection", { connected: true });
  });

  client.on("reconnect", () => {
    console.log("[MQTT] Reconnecting to broker...");
  });

  client.on("offline", () => {
    mqttConnected = false;
    io.emit("mqtt:connection", { connected: false });
  });

  client.on("error", (err) => {
    console.error("[MQTT] Error:", err.message);
  });

  client.on("message", (topic, payloadBuffer) => {
    try {
      const data = JSON.parse(payloadBuffer.toString("utf-8"));
      if (topic.endsWith("/status")) {
        io.emit("motor:status", data);
      } else {
        io.emit("motor:telemetry", data);
      }
    } catch (err) {
      console.warn(`[MQTT] Invalid JSON on topic ${topic}:`, err.message);
    }
  });
}

// Endpoint called by Admin panel to immediately apply new MQTT credentials/topic
app.post("/mqtt/reconnect", express.json(), (req, res) => {
  const { host, port, username, password, topic, enabled } = req.body || {};
  connectMqttWithConfig({
    host: host || activeConfig.host,
    port: parseInt(port || activeConfig.port, 10),
    username: username !== undefined ? username : activeConfig.username,
    password: password !== undefined ? password : activeConfig.password,
    topic: topic || activeConfig.topic,
    enabled: enabled !== undefined ? Boolean(enabled) : true,
  });
  res.json({ status: "reconnecting", config: { ...activeConfig, password: "***" } });
});

// Serve static files (disable default index.html so "/" always serves dashboard.html)
app.use(express.static(path.join(__dirname, "public"), { index: false }));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

io.on("connection", (socket) => {
  socket.emit("mqtt:connection", { connected: mqttConnected });
});

async function bootstrapMqtt() {
  if (!MQTT_ENABLED) {
    connectMqttWithConfig({ enabled: false });
    return;
  }
  try {
    const res = await fetch(`${DJANGO_API_URL}/api/mqtt-config/`);
    if (res.ok) {
      const cfg = await res.json();
      connectMqttWithConfig(cfg);
      return;
    }
  } catch {
    // Backend might still be starting up; fall back to env defaults
  }
  connectMqttWithConfig(activeConfig);
}

server.listen(PORT, () => {
  console.log(`[Express] Server listening on http://localhost:${PORT}`);
  console.log(`[Express] Proxying /api/* -> ${DJANGO_API_URL}`);
  bootstrapMqtt();
});
