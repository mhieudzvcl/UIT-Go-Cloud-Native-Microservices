import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

interface TokenPayload { userId: string; role: string; }
declare global { namespace Express { interface Request { user?: TokenPayload; } } }

export const authenticate = (req: Request, _res: Response, next: NextFunction): void => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next({ statusCode: 401, message: 'Authentication required' });
    return;
  }
  try {
    req.user = jwt.verify(header.substring(7), process.env.JWT_SECRET || '') as TokenPayload;
    next();
  } catch {
    next({ statusCode: 401, message: 'Invalid token' });
  }
};

export const errorHandler = (err: { statusCode?: number; message: string }, _req: Request, res: Response, _next: NextFunction): void => {
  res.status(err.statusCode || 500).json({ success: false, error: err.message || 'Internal server error' });
};
