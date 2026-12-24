/** Mock handlers for `commands/agent_action_commands.rs`. */
import { mockOpenExternal } from "./browser";
import { mockClip } from "./notes";
import { argString, type MockHandlerMap } from "./runtime";

export const agentActionsHandlers: MockHandlerMap = {
  cmd_agent_open_url: (args) => {
    const url = argString(args, "url");
    mockOpenExternal(url);
    return { kind: "opened", url };
  },
  cmd_agent_clip_url: (args) => ({ kind: "clipped_page", path: mockClip(argString(args, "url")) }),
};
