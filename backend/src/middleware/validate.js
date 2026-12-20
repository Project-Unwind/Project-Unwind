import {
  containsUnsafeKeys
} from "../utils/booking/secureInput.js";

export function validate(schema) {
  return async function validationMiddleware(req, res, next) {
    try {
      const input = {
        body: req.body === undefined ? {} : req.body,
        params: req.params ?? {},
        query: req.query ?? {}
      };

      // Centralized prototype pollution protection.
      if (containsUnsafeKeys(input)) {
        return res.status(400).json({
          success: false,
          message: "Input contains prohibited properties"
        });
      }

      let validatedData;

      // Complete Zod schema.
      if (typeof schema?.parseAsync === "function") {
        validatedData = await schema.parseAsync(input);
      } else {
        // Separate validation schemas.
        validatedData = {
          body: schema?.body
            ? await schema.body.parseAsync(input.body)
            : input.body,

          params: schema?.params
            ? await schema.params.parseAsync(input.params)
            : input.params,

          query: schema?.query
            ? await schema.query.parseAsync(input.query)
            : input.query
        };
      }

      req.body = validatedData.body;
      req.params = validatedData.params;

      // Express 5 exposes req.query through a getter.
      req.validatedQuery = validatedData.query;

      next();

    } catch (error) {
      if (
        error?.name === "ZodError" &&
        Array.isArray(error.issues)
      ) {
        return res.status(400).json({
          success: false,
          message: "Validation failed",
          errors: error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message
          }))
        });
      }

      next(error);
    }
  };
}