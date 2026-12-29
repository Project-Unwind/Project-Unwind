import {
    BOOKING_POLICIES
} from "../../config/booking/bookingPolicy.config.js";


export async function findAcceptedPolicyVersion(
    db,
    bookingId,
    userId
) {

    const policyKeys = BOOKING_POLICIES.map(
        policy => policy.key
    );

    const { rows } = await db.query(`

        SELECT

            policy_version,

            MAX(accepted_at) AS accepted_at

        FROM public.booking_policy_acceptances

        WHERE booking_id = $1::UUID

          AND user_id = $2::UUID

          AND policy_version IN (
              '2026-12-v1',
              '2026-12-v2'
          )

          AND policy_key = ANY($3::VARCHAR[])

        GROUP BY policy_version

        HAVING COUNT(DISTINCT policy_key) = $4

        ORDER BY

            MAX(accepted_at) DESC,

            policy_version DESC

        LIMIT 1

    `, [

        bookingId,

        userId,

        policyKeys,

        policyKeys.length

    ]);

    return rows[0]?.policy_version ?? null;

}