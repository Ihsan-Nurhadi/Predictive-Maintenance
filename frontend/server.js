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
const MQTT_HOST = process.env.MQTT_HOST || "127.0.0.1";
const MQTT_PORT = parseInt(process.env.MQTT_PORT || "1883", 10);
const MQTT_USERNAME = process.env.MQTT_USERNAME || "";
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "";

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

// Serve static files (disable default index.html so "/" always serves dashboard.html)
app.use(express.static(path.join(__dirname, "public"), { index: false }));

// Page routes (unified 3D + monitoring dashboard)
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

// MQTT client for real-time relay to browser (can be disabled via MQTT_ENABLED=false)
let mqttConnected = false;

if (MQTT_ENABLED) {
  const mqttUrl = `mqtt://${MQTT_HOST}:${MQTT_PORT}`;
  const mqttOptions = {
    clientId: `express-relay-${Math.random().toString(16).slice(2, 8)}`,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
  };
  if (MQTT_USERNAME) {
    mqttOptions.username = MQTT_USERNAME;
    mqttOptions.password = MQTT_PASSWORD;
  }

  const mqttClient = mqtt.connect(mqttUrl, mqttOptions);

  mqttClient.on("connect", () => {
    mqttConnected = true;
    console.log(`[MQTT] Connected to ${mqttUrl}`);
    mqttClient.subscribe(
      ["factory/motor/+/telemetry", "factory/motor/+/status"],
      { qos: 1 },
      (err) => {
        if (err) {
          console.error("[MQTT] Subscribe error:", err.message);
        } else {
          console.log("[MQTT] Subscribed to telemetry and status topics.");
        }
      }
    );
    io.emit("mqtt:connection", { connected: true });
  });

  mqttClient.on("reconnect", () => {
    console.log("[MQTT] Reconnecting to broker...");
  });

  mqttClient.on("offline", () => {
    mqttConnected = false;
    io.emit("mqtt:connection", { connected: false });
  });

  mqttClient.on("error", (err) => {
    console.error("[MQTT] Error:", err.message);
  });

  mqttClient.on("message", (topic, payloadBuffer) => {
    try {
      const data = JSON.parse(payloadBuffer.toString("utf-8"));
      if (topic.endsWith("/telemetry")) {
        io.emit("motor:telemetry", data);
      } else if (topic.endsWith("/status")) {
        io.emit("motor:status", data);
      }
    } catch (err) {
      console.warn(`[MQTT] Invalid JSON on topic ${topic}:`, err.message);
    }
  });
} else {
  console.log("[MQTT] Disabled (MQTT_ENABLED=false). Running in API/Demo mode.");
}

io.on("connection", (socket) => {
  socket.emit("mqtt:connection", { connected: mqttConnected });
});

server.listen(PORT, () => {
  console.log(`[Express] Server listening on http://localhost:${PORT}`);
  console.log(`[Express] Proxying /api/* -> ${DJANGO_API_URL}`);
});
