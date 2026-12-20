import AppError from "../../utils/AppError.js";

export const protectExpertOrigin = (
    req,
    res,
    next
) => {
    try {
        const configuredOrigin =
            process.env.FRONTEND_URL;

        if (!configuredOrigin) {
            throw new Error(
                "FRONTEND_URL is not configured"
            );
        }

        const frontend = new URL(configuredOrigin);

        const localDevelopment =
            process.env.NODE_ENV !== "production" &&
            frontend.protocol === "http:" &&
            ["localhost", "127.0.0.1"].includes(
                frontend.hostname
            );

        if (
            frontend.protocol !== "https:" &&
            !localDevelopment
        ) {
            throw new Error(
                "Unsafe frontend origin configuration"
            );
        }

        if (
            frontend.username ||
            frontend.password ||
            frontend.search ||
            frontend.hash ||
            frontend.pathname !== "/"
        ) {
            throw new Error(
                "Invalid frontend origin configuration"
            );
        }

        const requestOrigin =
            req.get("Origin");

        if (
            !requestOrigin ||
            requestOrigin !== frontend.origin
        ) {
            throw new AppError(
                "Request origin is not permitted",
                403
            );
        }

        next();

    } catch (error) {
        next(error);
    }
};