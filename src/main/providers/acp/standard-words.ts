// The words of the ACP standard, for a reader that must tell them from the words
// an agent made up. It is one question with a yes or a no, so that whoever asks
// (Report a problem, whose zip goes on a public ticket) needs to know no ACP.

/** The methods, updates and stop reasons of the ACP standard, and our own words for a turn that failed. */
const ACP_WORDS = new Set(
  `initialize authenticate logout session/new session/load session/list session/resume session/fork session/close session/delete
  session/prompt session/cancel session/update session/request_permission session/set_mode session/set_model
  session/set_config_option session/set_title fs/read_text_file fs/write_text_file terminal/create terminal/output terminal/release
  terminal/wait_for_exit terminal/kill elicitation/create elicitation/complete
  user_message_chunk agent_message_chunk agent_thought_chunk tool_call tool_call_update plan available_commands_update
  current_mode_update config_option_update session_info_update usage_update
  end_turn max_tokens max_turn_requests refusal cancelled error session-failed`.split(/\s+/)
);

/** Is this word the standard's, or ours for a turn that failed? Else the agent chose it. */
export const isStandardAcpWord = (word: string): boolean => ACP_WORDS.has(word);
