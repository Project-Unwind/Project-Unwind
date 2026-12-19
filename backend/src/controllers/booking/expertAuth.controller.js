import AppError from "../../utils/AppError.js";

import {
    loginExpert,
    refreshExpertSession
} from "../../services/booking/expertAuth.service.js";
import {
    checkExpertUsernameAvailability,
    generateCredentialVerification,
    changeExpertUsername,
    changeExpertPassword
} from "../../services/booking/expertCredentials.service.js";
import {
    getCurrentExpert,
    getExpertSessions,
    logoutExpert,
    logoutAllExpertDevices,
    revokeExpertDevice
} from "../../services/booking/expertSession.service.js";
import {
    generateExpertPasskeyRegistration,
    verifyExpertPasskeyRegistration
} from "../../services/booking/expertPasskeyRegistration.service.js";

import {
    generateExpertPasskeyAuthentication,
    verifyExpertPasskeyAuthentication
} from "../../services/booking/expertPasskeyAuthentication.service.js";

import {
    getExpertPasskeys,
    updateExpertPasskeyName,
    removeExpertPasskey
} from "../../services/booking/expertPasskeyManagement.service.js";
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

// ============================================
// PASSKEY REGISTRATION OPTIONS
// ============================================

export const expertPasskeyRegistrationOptions =
async (req, res, next) => {

    try {

        const data =
            await generateExpertPasskeyRegistration({
                ...req.expert,
                password: req.body.password
            });

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// VERIFY PASSKEY REGISTRATION
// ============================================

export const expertPasskeyRegistrationVerify =
async (req, res, next) => {

    try {

        const data =
            await verifyExpertPasskeyRegistration({
                ...req.expert,

                response: req.body.response,

                deviceName: req.body.deviceName
            });

        return res.status(201).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// PASSKEY AUTHENTICATION OPTIONS
// ============================================

export const expertPasskeyAuthenticationOptions =
async (req, res, next) => {

    try {

        const data =
            await generateExpertPasskeyAuthentication({
                username: req.body.username
            });

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// VERIFY PASSKEY AUTHENTICATION
// ============================================

export const expertPasskeyAuthenticationVerify =
async (req, res, next) => {

    try {

        const auth =
            await verifyExpertPasskeyAuthentication({

                response: req.body.response,

                device: {
                    deviceName:
                        req.body.deviceName,

                    browser:
                        req.body.browser,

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
// LIST PASSKEYS
// ============================================

export const expertPasskeys =
async (req, res, next) => {

    try {

        const data =
            await getExpertPasskeys(req.expert);

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// RENAME PASSKEY
// ============================================

export const expertRenamePasskey =
async (req, res, next) => {

    try {

        const data =
            await updateExpertPasskeyName({

                ...req.expert,

                passkeyId:
                    req.params.passkeyId,

                deviceName:
                    req.body.deviceName
            });

        return res.status(200).json({
            success: true,
            data
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// REVOKE PASSKEY
// ============================================

export const expertRevokePasskey =
async (req, res, next) => {

    try {

        const data =
            await removeExpertPasskey({

                ...req.expert,

                passkeyId:
                    req.params.passkeyId,

                password:
                    req.body.password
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

export const expertUsernameAvailability =
async (req, res, next) => {
    try {
        const data =
            await checkExpertUsernameAvailability(
                req.expert,
                req.validatedQuery
            );

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        next(error);
    }
};


export const expertCredentialVerificationOptions =
async (req, res, next) => {
    try {
        const data =
            await generateCredentialVerification(
                req.expert,
                req.body
            );

        return res.status(200).json({
            success: true,
            data
        });
    } catch (error) {
        next(error);
    }
};


export const expertChangeUsername =
async (req, res, next) => {
    try {
        const data =
            await changeExpertUsername(
                req.expert,
                req.body
            );

        return res.status(200).json({
            success: true,
            message:
                "Username changed. Please log in again.",
            data
        });
    } catch (error) {
        next(error);
    }
};


export const expertChangePassword =
async (req, res, next) => {
    try {
        const data =
            await changeExpertPassword(
                req.expert,
                req.body
            );

        return res.status(200).json({
            success: true,
            message:
                "Password changed. Please log in again.",
            data
        });
    } catch (error) {
        next(error);
    }
};