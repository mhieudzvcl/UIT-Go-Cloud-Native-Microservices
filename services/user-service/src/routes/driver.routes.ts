import { Router } from 'express';
import { registerDriver, getDriverProfile, approveDriver } from '../controllers/driver.controller';
import { authenticate, authorize } from '../middleware/auth';
import { validate, registerDriverSchema } from '../middleware/validate';

const router = Router();

// Register as driver (canonical route under /driver-profiles to avoid ALB clash with driver-service /drivers/*)
// Also keep POST /drivers for backwards compatibility with local/spec tests
router.post('/driver-profiles', authenticate, authorize('PASSENGER', 'DRIVER'), validate(registerDriverSchema), registerDriver);
router.post('/drivers', authenticate, authorize('PASSENGER', 'DRIVER'), validate(registerDriverSchema), registerDriver);

// Approve/update driver onboarding status
router.patch('/driver-profiles/:id/approve', authenticate, approveDriver);

// Get driver profile by driverId OR userId
router.get('/driver-profiles/:id', getDriverProfile);

export default router;
