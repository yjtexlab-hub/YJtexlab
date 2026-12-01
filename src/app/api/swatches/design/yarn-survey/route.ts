import type { NextRequest } from "next/server";
import { hasDesignSession } from "../auth";
import { json,sameOrigin } from "../../session";
import { readYarnGroups } from "../../../swatch-yarn-survey/catalog";
import { mint, scheduleHash } from "../../../swatch-yarn-survey/core.mjs";

export async function POST(request: NextRequest) {
  if(process.env.SWATCH_YARN_SURVEY_ENABLED!=="true")return json({error:"unavailable"},503);
  if(!sameOrigin(request)||!hasDesignSession(request))return json({error:"unauthorized"},403);
  try {
    const bearer=mint(process.env.SWATCHES_ADMIN_KEY,scheduleHash(await readYarnGroups()));
    return json({path:"/yarn-check/index.html#token="+bearer});
  } catch {return json({error:"unavailable"},503);}
}
