import { describe, expect, it } from "vitest";
import { videoDataLimits, videoDataView, videoTable } from "./data.ts";
import { videoDrawing, videoDrawingPainter } from "./drawing.ts";
import { applyVideoOperations, buildVideo, videoModelView } from "./edit.ts";

const orders = [
  ["day", "city", "total", ""],
  ["2026-03-14", "Oslo", "12.5", "x"],
  ["2026-03-15", "", "007", ""],
  ["", "", "", ""],
];

describe("the data of a video", () => {
  it("keeps the rows under the header, with numbers as numbers and codes as text", () => {
    const table = videoTable({ name: "orders", file: "orders.csv" }, orders);
    expect(table.columns).toEqual(["day", "city", "total", "column_4"]);
    expect(table.count).toBe(2);
    expect(JSON.parse(table.rows)).toEqual([
      ["2026-03-14", "Oslo", 12.5, "x"],
      ["2026-03-15", null, "007", null],
    ]);
  });

  it("keeps only the columns the film uses, and says which ones exist", () => {
    const table = videoTable({ name: "orders", file: "orders.csv", columns: ["total", "day"] }, orders);
    expect(table.columns).toEqual(["total", "day"]);
    expect(JSON.parse(table.rows)[0]).toEqual([12.5, "2026-03-14"]);
    expect(() => videoTable({ name: "orders", file: "orders.csv", columns: ["price"] }, orders)).toThrow(
      'orders.csv has no column "price". It has: day, city, total, column_4.',
    );
  });

  it("gives every column its own name", () => {
    const table = videoTable({ name: "orders", file: "orders.csv" }, [
      ["city_3", "city", "city", ""],
      ["a", "b", "c", "d"],
    ]);
    expect(table.columns).toEqual(["city_3", "city", "city_4", "column_4"]);
    const scenes = [{ name: "", seconds: 2, html: "<p>1</p>" }];
    expect(() => buildVideo({ css: "", data: [table, table], scenes })).toThrow("Two files in data are named orders");
  });

  it("refuses a file with no rows and one with too many", () => {
    expect(() => videoTable({ name: "orders", file: "orders.csv" }, [["day"]])).toThrow("no rows");
    const many = [["n"], ...Array.from({ length: videoDataLimits.rows + 1 }, (_, n) => [n])];
    expect(() => videoTable({ name: "orders", file: "orders.csv" }, many)).toThrow("Write a smaller file");
  });

  it("gives the drawings its rows as objects, whatever the text holds", () => {
    const table = videoTable({ name: "orders", file: "orders.csv", columns: ["city"] }, [
      ["city"],
      ['Os"lo </script> ${1} \\ \u2028 end'],
    ]);
    const video = buildVideo({
      css: "",
      data: [table],
      code: "const cities = data.orders.map((order) => order.city);",
      scenes: [{ name: "", seconds: 2, html: "", draw: "tell(cities)" }],
    });
    const said: unknown[] = [];
    const paint = new Function("tell", `return (${videoDrawingPainter})(${videoDrawing(video)?.source ?? ""}, null)`)(
      (value: unknown) => said.push(value),
    ) as (canvas: object, context: object, job: object) => void;
    paint({}, Object.create({ setTransform() {} }) as object, { draw: 0, seconds: 2, t: 1, start: 0, scale: 1 });
    expect(said).toEqual([['Os"lo </script> ${1} \\ \u2028 end']]);
  });

  it("reads a file again under the same name, and shows the model only its shape", async () => {
    const video = buildVideo({ css: "", scenes: [{ name: "", seconds: 2, html: "<p>1</p>" }] });
    const read = async ({ name, file }: { name: string; file: string }) => videoTable({ name, file }, orders);
    const same = async (text: string) => text;
    const once = await applyVideoOperations(
      video,
      [
        { op: "set_data", data: { name: "orders", file: "old.csv" } },
        { op: "set_data", data: { name: "orders", file: "new.csv" } },
      ],
      same,
      () => "s_added",
      read,
    );
    expect(once.data?.map(({ file }) => file)).toEqual(["new.csv"]);
    expect(videoModelView(once)).toContain(videoDataView(once.data![0]!));
    expect(videoDataView(once.data![0]!)).toContain("data.orders: 2 rows from new.csv, columns day, city, total");
  });
});
