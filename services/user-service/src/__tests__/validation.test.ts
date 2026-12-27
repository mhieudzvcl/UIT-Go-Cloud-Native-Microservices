import { registerSchema, loginSchema, registerDriverSchema } from '../middleware/validate';

describe('UserService Validation Schemas', () => {
  test('validates valid passenger registration payload', () => {
    const { error } = registerSchema.validate({
      email: 'passenger@uit.edu.vn',
      password: 'Password123!',
      fullName: 'Nguyen Van A',
      phone: '0901234567',
    });
    expect(error).toBeUndefined();
  });

  test('rejects invalid email on registration', () => {
    const { error } = registerSchema.validate({
      email: 'not-an-email',
      password: 'Password123!',
      fullName: 'Nguyen Van A',
    });
    expect(error).toBeDefined();
  });

  test('validates login payload', () => {
    const { error } = loginSchema.validate({
      email: 'passenger@uit.edu.vn',
      password: 'Password123!',
    });
    expect(error).toBeUndefined();
  });

  test('validates driver registration payload', () => {
    const { error } = registerDriverSchema.validate({
      licenseNumber: 'B2-12345678',
      vehiclePlate: '59A-123.45',
      vehicleType: 'CAR_4_SEAT',
      vehicleModel: 'Toyota Vios',
      vehicleColor: 'White',
    });
    expect(error).toBeUndefined();
  });
});
