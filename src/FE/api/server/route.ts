import { JsonResponse } from "../../../lib/api-helpers";
import { ApiHandler } from "../../../lib/types";

export const GET: ApiHandler = async (req, res, context) => {
    return JsonResponse(res, 200, { success: true });
};