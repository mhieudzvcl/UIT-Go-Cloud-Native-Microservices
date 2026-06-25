import WebSocket from 'ws';
import http from 'http';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../config/logger';

interface TokenPayload {
  userId: string;
  role: string;
}

interface ConnectedClient {
  userId: string;
  role: string;
  ws: WebSocket;
  connectedAt: Date;
}

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  timestamp: string;
}

/**
 * WebSocket Server for real-time notifications
 * 
 * Connection: ws://notification-service:8004/ws?token=<jwt>
 * 
 * Client authentication: JWT token passed as query param or Authorization header
 * 
 * Message types pushed to clients:
 *   - TRIP_ACCEPTED    → Passenger: your driver is coming
 *   - DRIVER_LOCATION  → Passenger: driver moved to new position
 *   - DRIVER_ARRIVED   → Passenger: driver is at pickup
 *   - TRIP_COMPLETED   → Both: trip ended
 *   - PAYMENT_SUCCESS  → Passenger: receipt
 *   - TRIP_OFFER       → Driver: new trip available (15s window)
 */
class WebSocketServer {
  private wss: WebSocket.Server;
  private clients: Map<string, ConnectedClient> = new Map();
  private jwtSecret: string;

  constructor(server: http.Server) {
    this.jwtSecret = process.env.JWT_SECRET || 'fallback-secret';

    this.wss = new WebSocket.Server({
      server,
      path: '/ws',
      verifyClient: this.verifyClient.bind(this),
    });

    this.wss.on('connection', this.handleConnection.bind(this));

    // Ping clients every 30s to keep connections alive
    setInterval(() => this.pingClients(), 30000);

    logger.info('[WebSocket] Server initialized');
  }

  private verifyClient(
    info: { req: http.IncomingMessage },
    callback: (res: boolean, code?: number, message?: string) => void
  ): void {
    try {
      const token = this.extractToken(info.req);
      if (!token) {
        callback(false, 401, 'Authentication required');
        return;
      }

      jwt.verify(token, this.jwtSecret);
      callback(true);
    } catch {
      callback(false, 401, 'Invalid token');
    }
  }

  private extractToken(req: http.IncomingMessage): string | null {
    // From query param: ws://host/ws?token=xxx
    const url = new URL(req.url || '', `http://${req.headers.host}`);
    const queryToken = url.searchParams.get('token');
    if (queryToken) return queryToken;

    // From Authorization header
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      return authHeader.substring(7);
    }

    return null;
  }

  private handleConnection(ws: WebSocket, req: http.IncomingMessage): void {
    const token = this.extractToken(req);
    if (!token) return;

    const payload = jwt.decode(token) as TokenPayload;
    const clientId = payload.userId;

    const client: ConnectedClient = {
      userId: clientId,
      role: payload.role,
      ws,
      connectedAt: new Date(),
    };

    this.clients.set(clientId, client);
    logger.info(`[WebSocket] Client connected: userId=${clientId} | total=${this.clients.size}`);

    // Send welcome message
    this.sendToClient(clientId, {
      id: uuidv4(),
      type: 'CONNECTED',
      title: 'Connected',
      body: 'Real-time notifications active',
      timestamp: new Date().toISOString(),
    });

    ws.on('message', (data) => {
      // Handle ping/pong from client
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'PING') {
          ws.send(JSON.stringify({ type: 'PONG', timestamp: new Date().toISOString() }));
        }
      } catch {
        // ignore
      }
    });

    ws.on('close', () => {
      this.clients.delete(clientId);
      logger.info(`[WebSocket] Client disconnected: userId=${clientId} | total=${this.clients.size}`);
    });

    ws.on('error', (err) => {
      logger.error(`[WebSocket] Error for userId=${clientId}:`, err);
      this.clients.delete(clientId);
    });
  }

  /**
   * Send a notification to a specific user
   */
  sendToUser(userId: string, notification: Notification): boolean {
    const client = this.clients.get(userId);

    if (!client || client.ws.readyState !== WebSocket.OPEN) {
      logger.warn(`[WebSocket] User not connected: ${userId}`);
      return false;
    }

    client.ws.send(JSON.stringify(notification));
    logger.info(`[WebSocket] Sent ${notification.type} to userId=${userId}`);
    return true;
  }

  /**
   * Alias for sendToUser
   */
  sendToClient(userId: string, notification: Notification): boolean {
    return this.sendToUser(userId, notification);
  }

  /**
   * Broadcast to all connected clients (admin use)
   */
  broadcast(notification: Notification): void {
    this.clients.forEach((client) => {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(JSON.stringify(notification));
      }
    });
  }

  /**
   * Get list of connected user IDs
   */
  getConnectedUsers(): string[] {
    return Array.from(this.clients.keys());
  }

  private pingClients(): void {
    this.clients.forEach((client, userId) => {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.ping();
      } else {
        this.clients.delete(userId);
      }
    });
  }
}

export { WebSocketServer, Notification };
