import { Router } from 'express';
import { register, login, getMe, updateMe, getUserById } from '../controllers/user.controller';
import { authenticate } from '../middleware/auth';
import { validate, registerSchema, loginSchema, updateProfileSchema } from '../middleware/validate';

const router = Router();

// Public routes
router.post('/users', validate(registerSchema), register);
router.post('/sessions', validate(loginSchema), login);

// Protected routes MUST be declared before /users/:id so "me" is never matched as :id
router.get('/users/me', authenticate, getMe);
router.put('/users/me', authenticate, validate(updateProfileSchema), updateMe);

// Internal service-to-service lookup
router.get('/users/:id', getUserById);

export default router;
