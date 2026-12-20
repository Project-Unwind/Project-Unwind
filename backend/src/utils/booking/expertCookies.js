export const EXPERT_REFRESH_COOKIE =
    "unwind_expert_refresh";

const COOKIE_PATH =
    "/api/booking/expert/auth";


// ============================================
// COOKIE CONFIGURATION
// ============================================

const getCookieOptions = () => {
    const isProduction =
        process.env.NODE_ENV === "production";

    return {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        path: COOKIE_PATH
    };
};


// ============================================
// SET REFRESH COOKIE
// ============================================

export const setExpertRefreshCookie = (
    res,
    refreshToken,
    sessionExpiresAt
) => {
    const expiry = new Date(sessionExpiresAt);

    if (
        !Number.isFinite(expiry.getTime()) ||
        expiry.getTime() <= Date.now()
    ) {
        throw new Error("Invalid expert cookie expiry");
    }

    res.cookie(
        EXPERT_REFRESH_COOKIE,
        refreshToken,
        {
            ...getCookieOptions(),
            expires: expiry
        }
    );
};


// ============================================
// READ REFRESH COOKIE
// ============================================

export const getExpertRefreshCookie = (req) => {
    const token =
        req.cookies?.[EXPERT_REFRESH_COOKIE];

    return typeof token === "string"
        ? token
        : null;
};


// ============================================
// CLEAR REFRESH COOKIE
// ============================================

export const clearExpertRefreshCookie = (res) => {
    res.clearCookie(
        EXPERT_REFRESH_COOKIE,
        getCookieOptions()
    );
};