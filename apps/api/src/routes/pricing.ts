import { Router } from "express";
import { readJSON, writeJSON } from "../lib/storage.js";
import { requireAdmin } from "../middleware/admin.js";
import { DEFAULT_PRICING, normalizePricing, parsePricing } from "../lib/pricing.js";

export function createPricingRouter(pricingFile: string): Router {
  const router = Router();

  router.get("/", async (_request, response, next) => {
    try {
      response.json(normalizePricing(await readJSON<unknown>(pricingFile, DEFAULT_PRICING)));
    } catch (error) {
      next(error);
    }
  });

  router.put("/", requireAdmin, async (request, response, next) => {
    try {
      const pricing = parsePricing(request.body as Record<string, unknown>);
      if (!pricing) {
        response.status(400).json({ message: "Alle Preise müssen ganze Eurobeträge zwischen 1 und 10.000 sein." });
        return;
      }
      await writeJSON(pricingFile, pricing);
      response.json(pricing);
    } catch (error) {
      next(error);
    }
  });

  return router;
}
