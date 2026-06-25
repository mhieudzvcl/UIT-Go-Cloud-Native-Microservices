import { Router } from 'express';
import { register, login, getMe, updateMe, getUserById } from '../controllers/user.controller';
import { authenticate } from '../middleware/auth';
import { validate, registerSchema, loginSchema, updateProfileSchema } from '../middleware/validate';

const router = Router();

// Public routes
router.post('/users', validate(registerSchema), register);
router.post('/sessions', validate(loginSchema), login);

// Internal service-to-service (no auth needed, called from within docker network)
router.get('/users/:id', getUserById);

// Protected routes
router.get('/users/me', authenticate, getMe);
router.put('/users/me', authenticate, validate(updateProfileSchema), updateMe);

export default router;
