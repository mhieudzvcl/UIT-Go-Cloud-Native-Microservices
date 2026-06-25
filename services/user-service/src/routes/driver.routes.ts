import { Router } from 'express';
import { registerDriver, getDriverProfile } from '../controllers/driver.controller';
import { authenticate, authorize } from '../middleware/auth';
import { validate, registerDriverSchema } from '../middleware/validate';

const router = Router();

// Register as driver (must be authenticated passenger)
router.post('/drivers', authenticate, authorize('PASSENGER', 'DRIVER'), validate(registerDriverSchema), registerDriver);

// Get driver profile (internal + public)
router.get('/drivers/:id', getDriverProfile);

export default router;
