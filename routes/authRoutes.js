import express from "express";
import { register, login } from "../Controller/authController.js";
// import { protect } from "../Middleware/authMiddleware.js";

const router = express.Router();

router.post("/register", register);
router.post("/login", login);

// Example of protected route
// router.get("/profile", protect, (req, res) => {
//   res.json(req.user);
// });

export default router;
