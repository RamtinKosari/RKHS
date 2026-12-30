"""Smoke-test installed Argos directions using public example sentences."""
import time

if __package__:
    from .bookshelf_translation import translate_selection
else:
    from bookshelf_translation import translate_selection

EXAMPLES = {
    ("en", "fa"): "The researchers found that the results were consistent across all experiments.",
    ("fa", "en"): "پژوهشگران دریافتند که نتایج در همه آزمایش‌ها سازگار بود.",
    ("en", "de"): "The researchers found that the results were consistent across all experiments.",
    ("de", "en"): "Die Forschenden stellten fest, dass die Ergebnisse in allen Experimenten übereinstimmten.",
}


def main():
    for (source, target), text in EXAMPLES.items():
        timings = []
        for _ in range(2):
            start = time.perf_counter()
            result = translate_selection(text, source, target)
            timings.append(time.perf_counter() - start)
        print(f"{source} → {target}: first {timings[0]:.3f}s, repeat {timings[1]:.3f}s")
        print(result)


if __name__ == "__main__":
    main()
