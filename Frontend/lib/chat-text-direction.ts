// Persian and other Arabic-script text should keep an RTL paragraph direction
// even when a message begins with an English product name.
export function chatTextDirection(text: string, language?: string): "rtl" | "ltr" {
  return language === "fa" || /\p{Script=Arabic}/u.test(text) ? "rtl" : "ltr"
}

export function isLatinSpeechWord(text: string) {
  return /\p{Script=Latin}/u.test(text) && !/\p{Script=Arabic}/u.test(text)
}
