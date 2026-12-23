import { Router } from 'express';
import { sendChatMessage } from '../controllers/chat.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';

const router = Router();

router.post('/', authenticateUser, sendChatMessage);

export default router;
