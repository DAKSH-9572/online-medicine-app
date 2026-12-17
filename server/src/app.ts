import cors from "cors";
import express from "express";
import helmet from "helmet";
import { config } from "./config.js";
import { errorHandler, notFound } from "./lib/errors.js";
import { authRouter } from "./modules/auth/routes.js";
import { adminMedicinesRouter, medicinesRouter } from "./modules/medicines/routes.js";
import { addressesRouter, profilesRouter } from "./modules/profiles/routes.js";
import { adminSymptomsRouter, triageRouter } from "./modules/triage/routes.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  const api = express.Router();
  api.use("/auth", authRouter);
  api.use("/profiles", profilesRouter);
  api.use("/addresses", addressesRouter);
  api.use("/triage", triageRouter);
  api.use("/medicines", medicinesRouter);
  api.use("/admin/medicines", adminMedicinesRouter);
  api.use("/admin/symptoms", adminSymptomsRouter);
  app.use("/api/v1", api);

  app.use((_req, _res, next) => next(notFound("Route")));
  app.use(errorHandler);
  return app;
}
