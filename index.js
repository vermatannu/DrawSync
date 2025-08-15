// backend/server.js
import express from "express";
import dotenv from "dotenv";
import cors from "cors";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import connectDB from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import WhiteBoardSessions from "./models/WhiteBoardSessions.js";

dotenv.config();

// Connect to MongoDB
connectDB();

const app = express();

// CORS middleware for REST API
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
  })
);

app.use(express.json());

// API routes
app.use("/api", authRoutes);

// Create HTTP & Socket.IO server
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
});

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
    credentials: true,
  },
});

const dbBuffers = new Map();

// tune these
const DB_FLUSH_INTERVAL_MS = 50;  // how often to write to DB
const DB_MAX_BATCH_SIZE = 1000;   // safety cap per flush
const DB_MAX_BUFFER_SIZE = 5000;  // backpressure cap (drop oldest if exceeded)

function getOrInitRoomBuffer(roomId) {
  let entry = dbBuffers.get(roomId);
  if (!entry) {
    entry = { points: [], timer: null };
    dbBuffers.set(roomId, entry);
  }
  return entry;
}

async function flushDB(roomId) {
  const entry = dbBuffers.get(roomId);
  if (!entry) return;
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (entry.points.length === 0) return;

  // take a slice to avoid huge $each
  const batch = entry.points.splice(0, DB_MAX_BATCH_SIZE);

  try {
    await WhiteBoardSessions.findOneAndUpdate(
      { roomId },
      {
        $push: { drawings: { $each: batch } },
        $set: { updatedAt: new Date() },
      },
      { upsert: true, new: false }
    );
  } catch (err) {
    console.error("DB write error (draw batch):", err);
    entry.points.unshift(...batch);
  }

  if (entry.points.length > 0) {
    entry.timer = setTimeout(() => flushDB(roomId), DB_FLUSH_INTERVAL_MS);
  }
}

function queuePointForDB(roomId, point) {
  const entry = getOrInitRoomBuffer(roomId);

  if (entry.points.length >= DB_MAX_BUFFER_SIZE) {
    const dropped = entry.points.length - DB_MAX_BUFFER_SIZE + 1;
    if (dropped > 0) entry.points.splice(0, dropped);
  }

  entry.points.push(point);

  if (!entry.timer) {
    entry.timer = setTimeout(() => flushDB(roomId), DB_FLUSH_INTERVAL_MS);
  }

  if (entry.points.length >= DB_MAX_BATCH_SIZE) {
    clearTimeout(entry.timer);
    entry.timer = null;
    // fire and forget
    flushDB(roomId);
  }
}

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;

  if (!token) return next(new Error("Authentication error: Token missing"));
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    socket.user = decoded;
    next();
  } catch (err) {
    next(new Error("Authentication error: Invalid token"));
  }
});

io.on("connection", (socket) => {
  console.log(`✅ User connected: ${socket.id}`);

  // JOIN ROOM
  socket.on("joinRoom", async (roomId) => {
    try {
      if (!roomId) return;

      socket.join(roomId);
      console.log(`${socket.user?.email ?? socket.id} joined room ${roomId}`);

      // Find or create room
      const session = await WhiteBoardSessions.findOneAndUpdate(
        { roomId },
        { $setOnInsert: { drawings: [], chats: [] } },
        { upsert: true, new: true }
      );

      // Send existing data to client
      socket.emit("loadSession", session);
    } catch (err) {
      console.error("joinRoom error:", err);
      socket.emit("error", { message: "Failed to join room." });
    }
  });

  socket.on("chatMessage", async ({ roomId, text }) => {
    try {
      if (!roomId || typeof text !== "string") return;
      const time = new Date()
      await WhiteBoardSessions.findOneAndUpdate(
        { roomId },
        {
          $push: { chats: { user: socket.user.username, email: socket.user.email, text,timestamp: time } },
          $set: { updatedAt: new Date() },
        },
        { upsert: true, new: true }
      );

      io.to(roomId).emit("chatMessage", {
        user: socket.user.username,
        email: socket.user.email,
        timestamp: time,
        text,
      });
    } catch (err) {
      console.error("chatMessage error:", err);
      socket.emit("error", { message: "Failed to send chat message." });
    }
  });

  socket.on("draw", ({ roomId, x, y, isDrawing, isErasing }) => {
    try {
      if (!roomId) return;
      if (typeof x !== "number" || typeof y !== "number") return;

      const point = {
        x,
        y,
        isDrawing: !!isDrawing,
        isErasing: !!isErasing,
        user: socket.user?.email ?? null,
        t: Date.now(),
      };

      io.to(roomId).emit("draw", { roomId, ...point });

      queuePointForDB(roomId, point);
    } catch (err) {
      console.error("draw error:", err);
    }
  });

  socket.on("disconnecting", () => {
    for (const roomId of socket.rooms) {
      if (roomId === socket.id) continue;
      const entry = dbBuffers.get(roomId);
      if (entry && entry.points.length) {
        clearTimeout(entry.timer);
        entry.timer = null;
        flushDB(roomId); // fire-and-forget
      }
    }
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    console.log(`❌ User disconnected: ${socket.id}`);
  });
});

const gracefulShutdown = async () => {
  console.log("Flushing pending draw buffers before shutdown…");
  const rooms = Array.from(dbBuffers.keys());
  await Promise.all(rooms.map((roomId) => flushDB(roomId)));
  process.exit(0);
};

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);
