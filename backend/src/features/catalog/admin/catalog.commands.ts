import { Router } from 'express';
import { clinicalCommandsRouter } from './clinical.commands.js';
import { pricingCommandsRouter } from './pricing.commands.js';
import { servicesCommandsRouter } from './services.commands.js';

export const catalogCommandsRouter = Router();

catalogCommandsRouter.use(servicesCommandsRouter);
catalogCommandsRouter.use(pricingCommandsRouter);
catalogCommandsRouter.use(clinicalCommandsRouter);
