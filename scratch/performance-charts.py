"""Draw the median and tail latency, and post-GC heap from stress JSON artifacts."""

import html
import json
import math
import sys
from pathlib import Path


def load(directory, engine, build):
    with (directory / f"{engine}-{build}.json").open(encoding="utf-8") as handle:
        return json.load(handle)["checkpoints"]


def text(x, y, value, *, weight=400, size=15, anchor="start", color="#293548"):
    value = html.escape(str(value))
    return (
        f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}" '
        f'font-weight="{weight}" text-anchor="{anchor}">{value}</text>'
    )


def series(directory, engine, memory):
    samples = []
    for build, name, color in (("before", "До", "#9c3d59"), ("after", "После", "#147e6b")):
        rows = load(directory, engine, build)
        if memory:
            supplement = directory / f"{engine}-heap-{build}.json"
            supplemental_heap = {}
            if supplement.exists():
                supplemental_heap = {
                    row["cycles"]: row["memory"].get("heapBytes")
                    for row in json.loads(supplement.read_text(encoding="utf-8"))["checkpoints"]
                }
            values = [(row["cycles"], row["idle"]["memory"].get("heapBytes") or supplemental_heap.get(row["cycles"]))
                      for row in rows]
            points = [
                (cycle, heap / 1048576) for cycle, heap in values if heap is not None
            ]
            samples.append((name, color, "", points))
        else:
            for metric, dash in (("p95", ""), ("p99", "5 5")):
                points = [(row["cycles"], row["during"]["summary"][metric]) for row in rows
                          if row["during"]["summary"]["count"]]
                samples.append((f"{name} · {metric}", color, dash, points))
    return samples


def panel(samples, name, x):
    left, right, top, bottom = x + 56, x + 452, 135, 359
    content = [text(x + 12, 103, name, size=21, weight=650)]
    values = [value for _, _, _, points in samples for _, value in points]
    if not values:
        return content + [text(left, 233, "JS heap недоступен в этом прогоне")]
    ceiling = max(values) * 1.1
    unit = 10 ** math.floor(math.log10(max(ceiling, 1) / 4))
    step = math.ceil(ceiling / unit / 4) * unit
    ceiling = step * 4
    to_x = lambda cycle: left + (right - left) * cycle / 200
    to_y = lambda value: bottom - (bottom - top) * value / ceiling
    for n in range(5):
        value = step * n
        y = to_y(value)
        content.append(f'<path d="M{left} {y} H{right}" stroke="#dce3eb"/>')
        content.append(text(left - 9, y + 5, f"{value:g}", anchor="end", size=12))
    for cycle in (0, 10, 50, 100, 200):
        tick = to_x(cycle)
        content.append(f'<path d="M{tick} {bottom} v5" stroke="#62758b"/>')
        content.append(text(tick, bottom + 20, cycle, anchor="middle", size=12))
    content.append(text(right, bottom + 42, "циклы", anchor="end", size=12))
    for index, (label, color, dash, points) in enumerate(samples):
        coords = [(round(to_x(c), 2), round(to_y(v), 2)) for c, v in points]
        coords_string = " ".join(f"{px},{py}" for px, py in coords)
        dashed = f' stroke-dasharray="{dash}"' if dash else ""
        content.append(f'<polyline points="{coords_string}" fill="none" stroke="{color}" stroke-width="2.3"{dashed}/>')
        for px, py in coords:
            content.append(f'<circle cx="{px}" cy="{py}" r="3.4" fill="{color}"/>')
        legend_x = left + index * 88
        content.append(f'<path d="M{legend_x} 431 h15" stroke="{color}" stroke-width="2.3"{dashed}/>')
        content.append(text(legend_x + 20, 435, label, size=12))
    return content


def draw(directory, output, memory):
    if memory:
        title = "JS-память после сборки мусора"
        subtitle = "МиБ · измерения сравниваются внутри одного браузера"
    else:
        title = "Время кадра при взаимодействии"
        subtitle = "Миллисекунды · линии p95 и p99 · шкала своя для каждого браузера"
    content = ['<rect width="1020" height="466" rx="16" fill="#f7f9fc"/>']
    content += [text(28, 39, title, size=25, weight=650), text(28, 65, subtitle, size=15)]
    for engine, name, x in (("floorp", "Floorp", 16), ("edge", "Edge / Chromium", 518)):
        content += panel(series(directory, engine, memory), name, x)
    svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1020 466" role="img" '+          'font-family="Segoe UI, Arial, sans-serif">' + "".join(content) + "</svg>"
    output.write_text(svg, encoding="utf-8")


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    draw(folder, folder / "frame-time.svg", False)
    draw(folder, folder / "js-heap.svg", True)
