import { Router } from 'express';
import { clinicalCommandsRouter } from './clinical.commands.js';
import { departmentsCommandsRouter } from './departments.commands.js';
import { pricingCommandsRouter } from './pricing.commands.js';
import { servicesCommandsRouter } from './services.commands.js';
import { variantsCommandsRouter } from './variants.commands.js';

export const catalogCommandsRouter = Router();

catalogCommandsRouter.use(servicesCommandsRouter);
catalogCommandsRouter.use(variantsCommandsRouter);
catalogCommandsRouter.use(pricingCommandsRouter);
catalogCommandsRouter.use(clinicalCommandsRouter);
catalogCommandsRouter.use(departmentsCommandsRouter);
