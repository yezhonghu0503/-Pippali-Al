import { randomUUID } from "node:crypto";
import { checkOrigin, db, handle, readOptions, RequestError } from "../../../lib/runs";
import { allTemplates, components, resolveFlow, validateFlow } from "../../../lib/flows";
import { readMode } from "../../../lib/billing";

export function GET() {
  return handle(async () => Response.json({ templates: allTemplates(), components }, { headers: { "Cache-Control": "no-store" } }));
}

export function POST(request: Request) {
  return handle(async () => {
    checkOrigin(request);
    const body = await request.json();
    if (typeof body?.name !== "string" || !body.name.trim() || body.name.length > 80 ||
        !body.params || typeof body.params !== "object") throw new RequestError("请填写模板名称和参数");
    const original = resolveFlow(body.template_id);
    const values = readOptions(body.params);
    const id = randomUUID().replaceAll("-", "");
    const definition = validateFlow({
      ...original, id, name: body.name.trim(), version: 1,
      params: { in_frame: values.start, out_frame: values.end, blend: values.blend, billing_mode: readMode(body.params.billing_mode),
        ...(original.kind === "video" ? { timeline: body.params.timeline } : {}) },
    });
    db().prepare("INSERT INTO flow_templates (id,definition,created_at) VALUES (?,?,?)")
      .run(id, JSON.stringify(definition), Date.now());
    return Response.json(definition, { status: 201 });
  });
}
