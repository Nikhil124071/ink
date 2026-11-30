// Forwards to the shared router (server/router.ts), which checks sign-in and permissions.
import { handle } from "../../../../server/router";
export const GET = (req: Request) => handle(req);
export const POST = (req: Request) => handle(req);
export const PUT = (req: Request) => handle(req);
export const PATCH = (req: Request) => handle(req);
export const DELETE = (req: Request) => handle(req);
