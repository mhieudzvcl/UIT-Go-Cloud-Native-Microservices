import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';
import { AppError } from './error';

export const validate = (schema: Joi.ObjectSchema) => {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const { error } = schema.validate(req.body, { abortEarly: false });

    if (error) {
      const message = error.details.map((d) => d.message).join(', ');
      return next(new AppError(message, 400));
    }

    next();
  };
};

// ─── Validation Schemas ───────────────────────────────────────────────────────

export const registerSchema = Joi.object({
  email: Joi.string().email().required().messages({
    'string.email': 'Please provide a valid email address',
    'any.required': 'Email is required',
  }),
  password: Joi.string().min(8).required().messages({
    'string.min': 'Password must be at least 8 characters',
    'any.required': 'Password is required',
  }),
  fullName: Joi.string().min(2).max(100).required().messages({
    'any.required': 'Full name is required',
  }),
  phone: Joi.string()
    .pattern(/^[0-9]{10,11}$/)
    .optional()
    .messages({
      'string.pattern.base': 'Phone must be 10-11 digits',
    }),
});

export const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

export const updateProfileSchema = Joi.object({
  fullName: Joi.string().min(2).max(100).optional(),
  phone: Joi.string().pattern(/^[0-9]{10,11}$/).optional(),
  avatarUrl: Joi.string().uri().optional(),
});

export const registerDriverSchema = Joi.object({
  licenseNumber: Joi.string().required(),
  vehiclePlate: Joi.string().required(),
  vehicleType: Joi.string().valid('MOTORBIKE', 'CAR_4_SEAT', 'CAR_7_SEAT').required(),
  vehicleModel: Joi.string().required(),
  vehicleColor: Joi.string().required(),
});
