import pool from "../../config/database.js";


const PUBLIC_LIST_FIELDS = `
    expert_id,
    display_name,
    professional_category,
    professional_title,
    specialization,
    professional_summary,
    years_of_experience,
    country,
    state,
    city,
    languages,
    published_at
`;


const PUBLIC_DETAIL_FIELDS = `
    ${PUBLIC_LIST_FIELDS},
    profile_id,
    biography,
    qualifications,
    credentials
`;


export async function listPublicExpertProfiles({

    page = 1,
    limit = 20,
    search,
    category,
    city,
    language

} = {}, db = pool) {

    const conditions = [];
    const values = [];

    const addValue = value => {

        values.push(value);

        return `$${values.length}`;

    };


    if (search) {

        const parameter = addValue(search);

        conditions.push(`
            (
                STRPOS(
                    LOWER(COALESCE(display_name, '')),
                    LOWER(${parameter})
                ) > 0

                OR STRPOS(
                    LOWER(COALESCE(professional_title, '')),
                    LOWER(${parameter})
                ) > 0

                OR STRPOS(
                    LOWER(COALESCE(specialization, '')),
                    LOWER(${parameter})
                ) > 0

                OR STRPOS(
                    LOWER(COALESCE(professional_summary, '')),
                    LOWER(${parameter})
                ) > 0
            )
        `);

    }


    if (category) {

        conditions.push(`
            LOWER(professional_category) =
            LOWER(${addValue(category)})
        `);

    }


    if (city) {

        conditions.push(`
            LOWER(city) =
            LOWER(${addValue(city)})
        `);

    }


    if (language) {

        conditions.push(`
            EXISTS (
                SELECT 1
                FROM jsonb_array_elements_text(
                    CASE
                        WHEN jsonb_typeof(languages) = 'array'
                        THEN languages
                        ELSE '[]'::jsonb
                    END
                ) AS lang(value)

                WHERE LOWER(lang.value) =
                    LOWER(${addValue(language)})
            )
        `);

    }


    const whereClause = conditions.length
        ? `WHERE ${conditions.join(" AND ")}`
        : "";


    const limitParameter = `$${values.length + 1}`;

    const offsetParameter = `$${values.length + 2}`;


    const [result, count] = await Promise.all([

        db.query(
            `
            SELECT ${PUBLIC_LIST_FIELDS}

            FROM public.booking_public_expert_profiles

            ${whereClause}

            ORDER BY published_at DESC, expert_id

            LIMIT ${limitParameter}
            OFFSET ${offsetParameter}
            `,
            [
                ...values,
                limit,
                (page - 1) * limit
            ]
        ),

        db.query(
            `
            SELECT COUNT(*)::INTEGER AS total

            FROM public.booking_public_expert_profiles

            ${whereClause}
            `,
            values
        )

    ]);


    const total = count.rows[0].total;


    return {

        experts: result.rows,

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
        SELECT ${PUBLIC_DETAIL_FIELDS}

        FROM public.booking_public_expert_profiles

        WHERE expert_id = $1
        `,
        [expertId]
    );

    return rows[0] ?? null;

}