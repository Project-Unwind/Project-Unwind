import rateLimit from "express-rate-limit";


/*
|--------------------------------------------------------------------------
| Authentication Limiter
|--------------------------------------------------------------------------
|
| Use for login, signup/register, forgot-password and similar
| authentication endpoints.
|
*/

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 20,

  standardHeaders: "draft-7",
  legacyHeaders: false,

  message: {
    success: false,
    message:
      "Too many authentication attempts. Please try again later."
  }
});


/*
|--------------------------------------------------------------------------
| OTP Limiter
|--------------------------------------------------------------------------
|
| Use only for OTP sending / resending endpoints.
|
*/

export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,

  limit: 5,

  standardHeaders: "draft-7",
  legacyHeaders: false,

  message: {
    success: false,
    message:
      "Too many OTP requests. Please try again later."
  }
});

/*
|--------------------------------------------------------------------------
| Account Deletion OTP Limiter
|--------------------------------------------------------------------------
|
| Protects account deletion OTP sending / resending.
| This limiter should only be used on the endpoint that sends
| account deletion verification codes.
|
*/

export const accountDeletionOtpLimiter =
  rateLimit({
    windowMs: 15 * 60 * 1000,

    limit: 5,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
      success: false,
      message:
        "Too many account deletion verification requests. Please try again later."
    }
  });
/*
|--------------------------------------------------------------------------
| Admin Password Verification Limiter
|--------------------------------------------------------------------------
|
| Protects the shared admin password from brute-force attempts.
| Successful requests are not counted.
|
*/

export const adminAccessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,

  limit: 5,

  standardHeaders: "draft-7",
  legacyHeaders: false,

  skipSuccessfulRequests: true,

  message: {
    success: false,
    message:
      "Too many admin access attempts. Please try again in 15 minutes."
  }
});


/*
|--------------------------------------------------------------------------
| Admin Read Limiter
|--------------------------------------------------------------------------
|
| For admin dashboard reads:
| users, reports, testimonials, audit logs, statistics, etc.
|
*/

export const adminReadLimiter = rateLimit({
  windowMs: 60 * 1000,

  limit: 120,

  standardHeaders: "draft-7",
  legacyHeaders: false,

  message: {
    success: false,
    message:
      "Too many admin requests. Please slow down."
  }
});


/*
|--------------------------------------------------------------------------
| Admin Action Limiter
|--------------------------------------------------------------------------
|
| For moderation/write actions:
| warnings, restrictions, suspensions, bans,
| report decisions, testimonial decisions, etc.
|
*/

export const adminActionLimiter = rateLimit({
  windowMs: 60 * 1000,

  limit: 30,

  standardHeaders: "draft-7",
  legacyHeaders: false,

  message: {
    success: false,
    message:
      "Too many admin actions. Please wait before performing more actions."
  }
});

// ============================================
// EXPERT APPLICATION RATE LIMITERS
// ============================================

function createApplicationLimiter({
    windowMs,
    limit,
    message
}) {
    return rateLimit({
        windowMs,
        limit,

        standardHeaders: "draft-7",
        legacyHeaders: false,

        keyGenerator: (req) => {
            if (!req.user?.user_id) {
                throw new Error(
                    "Application limiter requires authentication"
                );
            }

            return `application:${req.user.user_id}`;
        },

        message: {
            success: false,
            message
        }
    });
}


// ============================================
// APPLICATION READS
// ============================================

export const expertApplicationReadLimiter =
    createApplicationLimiter({
        windowMs: 60 * 1000,
        limit: 120,
        message:
            "Too many application requests. Please slow down."
    });


// ============================================
// APPLICATION WRITES
// ============================================

export const expertApplicationWriteLimiter =
    createApplicationLimiter({
        windowMs: 60 * 1000,
        limit: 60,
        message:
            "Too many application updates. Please slow down."
    });


// ============================================
// DOCUMENT UPLOADS
// ============================================

export const expertDocumentUploadLimiter =
    createApplicationLimiter({
        windowMs: 15 * 60 * 1000,
        limit: 15,
        message:
            "Too many document uploads. Please try again later."
    });


// ============================================
// DOCUMENT DOWNLOADS
// ============================================

export const expertDocumentDownloadLimiter =
    createApplicationLimiter({
        windowMs: 60 * 1000,
        limit: 15,
        message:
            "Too many document downloads. Please slow down."
    });


// ============================================
// APPLICATION LIFECYCLE ACTIONS
// ============================================

export const expertApplicationActionLimiter =
    createApplicationLimiter({
        windowMs: 10 * 60 * 1000,
        limit: 10,
        message:
            "Too many application actions. Please try again later."
    });

    // ============================================
// ADMIN EXPERT APPLICATION RATE LIMITERS
// ============================================

function createAdminExpertLimiter({
    windowMs,
    limit,
    message
}) {
    return rateLimit({
        windowMs,
        limit,

        standardHeaders: "draft-7",
        legacyHeaders: false,

        keyGenerator: (req) => {

            if (!req.user?.user_id) {
                throw new Error(
                    "Authenticated administrator required"
                );
            }

            return `admin-expert:${req.user.user_id}`;
        },

        message: {
            success: false,
            message
        }
    });
}


export const adminExpertReadLimiter =
    createAdminExpertLimiter({
        windowMs: 60 * 1000,
        limit: 120,
        message:
            "Too many application requests. Try again shortly."
    });


export const adminExpertReviewLimiter =
    createAdminExpertLimiter({
        windowMs: 10 * 60 * 1000,
        limit: 20,
        message:
            "Too many review requests. Try again later."
    });


export const adminExpertVoteLimiter =
    createAdminExpertLimiter({
        windowMs: 10 * 60 * 1000,
        limit: 30,
        message:
            "Too many voting requests. Try again later."
    });


export const adminExpertDocumentLimiter =
    createAdminExpertLimiter({
        windowMs: 60 * 1000,
        limit: 15,
        message:
            "Too many document requests. Try again shortly."
    });

    export const bookingPreAuthLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 180,

    standardHeaders: "draft-7",
    legacyHeaders: false,

    message: {
        success: false,
        message: "Too many booking requests. Please slow down."
    }
});