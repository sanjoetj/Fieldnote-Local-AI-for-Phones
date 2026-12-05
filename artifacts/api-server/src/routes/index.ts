import { Router, type IRouter } from "express";
import healthRouter from "./health";
import sandboxRouter from "./sandbox";
import desktopRouter from "./desktop";

const router: IRouter = Router();

router.use(healthRouter);
router.use(sandboxRouter);
router.use(desktopRouter);

export default router;
