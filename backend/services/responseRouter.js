import { templates } from "./responseTemplates.js";

/** Select a deterministic localized template. Never pass operational facts to a model. */
export const routeResponse = ({ intent, context, isHausa }) => {
  const lang = isHausa ? "ha" : "en";
  return (templates[intent] || templates.GENERAL_CHAT)[lang](context);
};
export default { routeResponse };
