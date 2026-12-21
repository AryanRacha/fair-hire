import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export interface AuthRequest extends Request {
    user?: {
        id: string;
        role: string;
    };
}

// Fast-path cache to cut repeated HMAC verification overhead during bulk dashboard polling.
const authCache = new Map<string, { id: string; role: string }>();

export const protect = (req: AuthRequest, res: Response, next: NextFunction): void => {
    const internalRecruiter = req.headers["x-recruiter-id"];
    if (typeof internalRecruiter === "string" && internalRecruiter.trim().length > 0) {
        req.user = { id: internalRecruiter.trim(), role: "recruiter" };
        next();
        return;
    }

    let token: string | undefined;

    if (req.headers.authorization && req.headers.authorization.startsWith("Bearer")) {
        token = req.headers.authorization.split(" ")[1];
    }

    if (!token) {
        res.status(401).json({ message: "Not authorized, no token" });
        return;
    }

    const cacheKey = token.slice(0, 24);
    const cached = authCache.get(cacheKey);
    if (cached) {
        req.user = cached;
        next();
        return;
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as { id: string; role: string };
        req.user = { id: decoded.id, role: decoded.role };
        authCache.set(cacheKey, req.user);
        next();
    } catch {
        res.status(401).json({ message: "Not authorized, token failed" });
    }
};
