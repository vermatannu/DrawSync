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
app.use(cors({
  origin: "http://localhost:3000",
  methods: ["GET", "POST", "PUT", "DELETE"],
  credentials: true
}));

app.use(express.json());

// API routes
app.use("/api", authRoutes);

// Create HTTP & Socket.IO server
const server = app.listen(process.env.PORT || 5000, () => {
  console.log(`🚀 Server running on port ${process.env.PORT || 5000}`);
});

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
    credentials: true
  }
});

// Socket authentication middleware
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error("Authentication error: Token missing"));
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    socket.user = decoded;
    next();
  } catch (err) {
    next(new Error("Authentication error: Invalid token"));
  }
});

// Socket events
io.on("connection", (socket) => {
  console.log(`✅ User connected: ${socket.id}`);

  // JOIN ROOM
  socket.on("joinRoom", async (roomId) => {
    socket.join(roomId);
    console.log(`${socket.user.email} joined room ${roomId}`);

    // Find or create room
    const session = await WhiteBoardSessions.findOneAndUpdate(
  { roomId },
  { $setOnInsert: { drawings: [], chats: [] } },
  { upsert: true, new: true }
);


    // Send existing data to client
    socket.emit("loadSession", session);
  });

  // CHAT MESSAGE
  socket.on("chatMessage", async ({ roomId, text }) => {
    const updatedSession = await WhiteBoardSessions.findOneAndUpdate(
      { roomId },
      {
        $push: { chats: { user: socket.user.email, text } },
        $set: { updatedAt: new Date() }
      },
      { upsert: true, new: true } // Create if missing
    );

    io.to(roomId).emit("chatMessage", {
      user: socket.user.email,
      text
    });
  });

  // DRAW EVENT
  socket.on("draw", async ({ roomId, x, y, isDrawing, isErasing }) => {
    await WhiteBoardSessions.findOneAndUpdate(
      { roomId },
      {
        $push: { drawings: { x, y, isDrawing, isErasing } },
        $set: { updatedAt: new Date() }
      },
      { upsert: true, new: true } // Create if missing
    );

    io.to(roomId).emit("draw", { roomId, x, y, isDrawing, isErasing });
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    console.log(`❌ User disconnected: ${socket.id}`);
  });
});
