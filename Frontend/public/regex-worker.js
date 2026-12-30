self.onmessage = (event) => {
  const { pattern, flags, text } = event.data
  try {
    const regex = new RegExp(pattern, flags.includes("g") ? flags : flags + "g")
    const matches = []
    let match
    while ((match = regex.exec(text)) !== null) {
      matches.push({ index: match.index, value: match[0], groups: match.slice(1).map((v) => v ?? null) })
      if (matches.length >= 200) break
      if (!match[0].length) {
        const point = text.codePointAt(regex.lastIndex)
        regex.lastIndex += regex.unicode && point > 0xffff ? 2 : 1
      }
    }
    self.postMessage({ matches, limited: matches.length >= 200 })
  } catch (error) {
    self.postMessage({ error: error.message || "Invalid regular expression." })
  }
}
