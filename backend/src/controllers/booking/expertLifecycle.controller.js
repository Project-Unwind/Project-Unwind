import {
    getExpertMembershipStatus,
    deactivateExpertMembership,
    reactivateExpertMembership
} from "../../services/booking/expertLifecycle.service.js";


// ============================================
// MEMBERSHIP STATUS
// ============================================

export const getMembershipStatus = async (
    req,
    res,
    next
) => {
    try {
        const result = await getExpertMembershipStatus(
            req.user.user_id
        );

        res.status(200).json({
            success: true,
            data: result
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// DEACTIVATE MEMBERSHIP
// ============================================

export const deactivateMembership = async (
    req,
    res,
    next
) => {
    try {
        const result = await deactivateExpertMembership({
            expertId: req.expert.expertId,
            sessionId: req.expert.sessionId,
            confirmation: req.body.confirmation
        });

        res.status(
            result.deactivated ? 200 : 409
        ).json({
            success: result.deactivated,
            data: result
        });

    } catch (error) {
        next(error);
    }
};


// ============================================
// REACTIVATE MEMBERSHIP
// ============================================

export const reactivateMembership = async (
    req,
    res,
    next
) => {
    try {
        const result = await reactivateExpertMembership({
            userId: req.user.user_id,
            password: req.body.password,
            confirmation: req.body.confirmation
        });

        res.status(200).json({
            success: true,
            data: result
        });

    } catch (error) {
        next(error);
    }
};