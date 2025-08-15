import mongoose from "mongoose";

const drawEventSchema = new mongoose.Schema({
  x: Number,
  y: Number,
  isDrawing: Boolean,
  isErasing: Boolean,
  timestamp: { type: Date, default: Date.now }
});

const chatMessageSchema = new mongoose.Schema({
  user: String,
  email: String,
  text: String,
  timestamp: { type: Date, default: Date.now }
});

const whiteboardSessionSchema = new mongoose.Schema({
  roomId: { type: String, required: true, unique: true },
  drawings: [drawEventSchema],
  chats: [chatMessageSchema],
  updatedAt: { type: Date, default: Date.now }
});

export default mongoose.model("WhiteboardSession", whiteboardSessionSchema);
