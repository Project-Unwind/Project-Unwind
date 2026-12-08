import AppError from "../../utils/AppError.js";

import {
    loginExpert,
    refreshExpertSession
} from "../../services/booking/expertAuth.service.js";

import {
    getCurrentExpert,
    getExpertSessions,
    logoutExpert,
    logoutAllExpertDevices,
    revokeExpertDevice
} from "../../services/booking/expertSession.service.js";

import {
    requestExpertPasswordReset,
    resetExpertPassword
} from "../../services/booking/expertPassword.service.js";

import {
    setExpertRefreshCookie,
    getExpertRefreshCookie,
    clearExpertRefreshCookie
} from "../../utils/booking/expertCookies.js";


// ============================================
// SAFE AUTHENTICATION RESPONSE
// ============================================

const sendAuthResponse = (res, auth) => {
    const {
        refreshToken,
        ...publicAuth
    } = auth;

    setExpertRefreshCookie(
        res,
        refreshToken,
        auth.sessionExpiresAt
    );

    return res.status(200).json({
        success: true,
        data: publicAuth
    });
};


// ============================================
// LOGIN
// ============================================

export const expertLogin = async (
    req,
    res,
    next
) => {
    try {
        const auth = await loginExpert({
            username: req.body.username,
            password: req.body.password,

            device: {
                deviceName: req.body.deviceName,
                browser: req.body.browser,
                operatingSystem:
                    req.body.operatingSystem,

                ipAddress: req.ip,

                userAgent:
                    req.get("User-Agent")
            }
        });

        return sendAuthResponse(res, auth);

    } catch (error) {
        next(error);
    }
};


// ============================================
// REFRESH
// ============================================

export const expertRefresh = async (
    req,
    res,
    next
) => {
    try {
        const token =
            getExpertRefreshCookie(req);

        if (!token) {
            throw new AppError(
                "Expert refresh token required",
                401
            );
        }

        const auth =
            await refreshExpertSession(token);

        return sendAuthResponse(res, auth);

    } catch (error) {
        if (error.statusCode === 401) {
            clearExpertRefreshCookie(res);
        }

        next(error);
    }
};


// ============================================
// CURRENT EXPERT
// ============================================

export const expertMe = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await getCurrentExpert(req.expert);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// ACTIVE SESSIONS
// ============================================

export const expertSessions = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await getExpertSessions(req.expert);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// LOGOUT
// ============================================

export const expertLogout = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await logoutExpert(req.expert);

        clearExpertRefreshCookie(res);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// LOGOUT ALL DEVICES
// ============================================

export const expertLogoutAll = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await logoutAllExpertDevices(
                req.expert
            );

        clearExpertRefreshCookie(res);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// REVOKE DEVICE
// ============================================

export const expertRevokeSession = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await revokeExpertDevice({
                ...req.expert,

                targetSessionId:
                    req.params.sessionId
            });

        if (data.currentSessionRevoked) {
            clearExpertRefreshCookie(res);
        }

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// FORGOT PASSWORD
// ============================================

export const expertForgotPassword = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await requestExpertPasswordReset({
                username: req.body.username
            });

        return res.status(200).json({
            success: true,
            message: data.message
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// RESET PASSWORD
// ============================================

export const expertResetPassword = async (
    req,
    res,
    next
) => {
    try {
        const data =
            await resetExpertPassword({
                token: req.body.token,

                newPassword:
                    req.body.newPassword
            });

        clearExpertRefreshCookie(res);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};