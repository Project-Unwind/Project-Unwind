import {
    verifyExpertInvitation,
    setupExpertPassword
} from "../../services/booking/onboarding.service.js";


// ============================================
// VERIFY EXPERT INVITATION OTP
// ============================================

export async function verifyInvitationOTP(
    req,
    res,
    next
) {
    try {
        const {
            invitationId,
            otp
        } = req.body;

        const result = await verifyExpertInvitation({
            invitationId,
            otp
        });

        return res.status(200).json({
            success: true,

            message: result.emailSent
                ? "Invitation verified successfully. Check your email to complete your expert account setup."
                : "Invitation verified successfully, but the password setup email could not be delivered. Please contact the administrator.",

            data: {
                verified: result.verified,
                onboardingStatus:
                    result.onboardingStatus,
                emailSent: result.emailSent
            }
        });

    } catch (error) {
        next(error);
    }
}


// ============================================
// SETUP EXPERT PASSWORD AND ACTIVATE ACCOUNT
// ============================================

export async function completeExpertPasswordSetup(
    req,
    res,
    next
) {
    try {
        const {
            setupToken,
            password,
            confirmPassword
        } = req.body;

        const result = await setupExpertPassword({
            setupToken,
            password,
            confirmPassword
        });

        return res.status(200).json({
            success: true,

            message:
                "Expert account activated successfully. You can now proceed to expert login.",

            data: {
                expertId: result.expertId,
                expertUsername:
                    result.expertUsername,
                displayName:
                    result.displayName,
                onboardingStatus:
                    result.onboardingStatus,
                isListed:
                    result.isListed
            }
        });

    } catch (error) {
        next(error);
    }
}