import AppError from "../utils/AppError.js";

export function csrfProtection(req, res, next) {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        return next();
    }

    const origin = req.get("Origin");

    const hasCookies = Boolean(req.headers.cookie);

    // Allow non-browser requests without ambient cookies.
    if (!origin && !hasCookies) {
        return next();
    }

    let trustedOrigin;

    try {
        trustedOrigin = new URL(
            process.env.FRONTEND_URL
        ).origin;
    } catch {
        return next(
            new AppError(
                "Trusted origin configuration unavailable",
                503
            )
        );
    }

    if (!origin || origin !== trustedOrigin) {
        return next(
            new AppError("Request origin is not permitted", 403)
        );
    }

    return next();
}