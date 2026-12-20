import pool from "../../config/database.js";


export async function listPublicExpertProfiles({
    page = 1,
    limit = 20
}, db = pool) {

    const { rows } = await db.query(
        `
        SELECT *

        FROM public.booking_public_expert_profiles

        ORDER BY published_at DESC, expert_id

        LIMIT $1 OFFSET $2
        `,
        [
            limit,
            (page - 1) * limit
        ]
    );

    const count = await db.query(
        `
        SELECT COUNT(*)::INTEGER AS total

        FROM public.booking_public_expert_profiles
        `
    );

    const total = count.rows[0].total;

    return {

        experts: rows,

        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit)
        }

    };

}


export async function findPublicExpertProfile(
    expertId,
    db = pool
) {

    const { rows } = await db.query(
        `
        SELECT *

        FROM public.booking_public_expert_profiles

        WHERE expert_id = $1
        `,
        [expertId]
    );

    return rows[0] ?? null;

}