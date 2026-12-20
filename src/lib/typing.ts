/** For fields that hold names and work words: macOS must not "correct" them
 * ("kafka" became "kafkaesque"). Spelling is still underlined in notes. */
export const AS_TYPED = { autoCorrect: "off", autoCapitalize: "off", spellCheck: false } as const;
