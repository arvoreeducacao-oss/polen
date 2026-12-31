import { describe, expect, it } from "vitest";
import { findSecrets, hideKnownSecrets, secretOutputFilter } from "./detect.ts";

const joined = (...pieces: string[]) => pieces.join("");

const samples = {
  openai: joined("sk-proj-", "a1B2c3D4e5".repeat(4)),
  anthropic: joined("sk-ant-api03-", "Z9y8X7w6V5".repeat(4)),
  github: joined("ghp_", "A1b2C3d4E5f6".repeat(3)),
  githubFine: joined("github_pat_", "11ABCDEFG0".repeat(6)),
  aws_key: joined("AKIA", "NORTHWIND", "0000000"),
  aws_secret: joined("Northwind", "Example", "/".repeat(2), "x".repeat(22)),
  slack: joined("xox", "b-", "1234567890-0987654321-", "Nw".repeat(8)),
  slack_webhook: joined(
    "https://hooks.",
    "slack.com/services/",
    "T0",
    "0".repeat(7),
    "/B0",
    "0".repeat(7),
    "/",
    "N".repeat(24),
  ),
  stripe: joined("sk_", "live_", "Nw".repeat(12)),
  jwt: joined("eyJ", "hbGciOiJub25lIn0", ".eyJ", "zdWIiOiJub3J0aHdpbmQifQ", ".", "c2lnbmF0dXJlLW5vcnRod2luZA"),
  private_key: joined(
    "-----BEGIN OPENSSH ",
    "PRIVATE KEY-----\n",
    "Tm9ydGh3aW5k".repeat(3),
    "\n-----END OPENSSH ",
    "PRIVATE KEY-----",
  ),
};

describe("finding secrets in text", () => {
  it("recognizes each known format", () => {
    const kinds = (text: string) => findSecrets(text).map((found) => found.kind);

    expect(kinds(`use ${samples.openai} please`)).toEqual(["openai"]);
    expect(kinds(samples.anthropic)).toEqual(["anthropic"]);
    expect(kinds(samples.github)).toEqual(["github"]);
    expect(kinds(samples.githubFine)).toEqual(["github"]);
    expect(kinds(`id ${samples.aws_key}`)).toEqual(["aws_key"]);
    expect(kinds(`aws_secret_access_key = ${samples.aws_secret}`)).toEqual(["aws_secret"]);
    expect(kinds(samples.slack)).toEqual(["slack"]);
    expect(kinds(samples.slack_webhook)).toEqual(["slack_webhook"]);
    expect(kinds(samples.stripe)).toEqual(["stripe"]);
    expect(kinds(`Bearer ${samples.jwt}`)).toEqual(["jwt"]);
    expect(kinds(samples.private_key)).toEqual(["private_key"]);
    expect(kinds("postgres://app:s3cr3t-Pa55@db.northwind.test/crm")).toEqual(["url_password"]);
  });

  it("hides only the password of an address and only the value of an AWS secret line", () => {
    expect(hideKnownSecrets("postgres://app:s3cr3t-Pa55@db.northwind.test/crm").text).toBe(
      "postgres://app:[hidden secret]@db.northwind.test/crm",
    );
    expect(hideKnownSecrets(`AWS_SECRET_ACCESS_KEY=${samples.aws_secret}`).text).toBe(
      "AWS_SECRET_ACCESS_KEY=[hidden secret]",
    );
  });

  it("leaves ordinary text, short prefixes and placeholder passwords alone", () => {
    const ordinary = [
      "the task-list is at https://northwind.test/tasks?page=2",
      "sk-short and ghp_short",
      "connect with postgres://app:${DB_PASSWORD}@db.northwind.test/crm or https://user:<password>@host.test",
      "order AKIA12 shipped",
      "eyJ alone is not a token",
    ];
    for (const text of ordinary) expect(hideKnownSecrets(text)).toEqual({ text, hidden: 0 });
  });

  it("does not hide the same value twice when a format sits inside another", () => {
    const text = `Authorization: Bearer ${samples.anthropic}`;

    expect(hideKnownSecrets(text)).toEqual({ text: "Authorization: Bearer [hidden secret]", hidden: 1 });
  });
});

describe("the output filter", () => {
  it("names vault values and hides known formats, and counts both", () => {
    const vault = {
      hide: (text: string) => {
        const replaced = text.replaceAll("nw_live_7f3a9c21e5b84d06", "[hidden secret NORTHWIND_CRM_KEY]");
        return { text: replaced, hidden: replaced === text ? 0 : 1 };
      },
    };

    const result = secretOutputFilter(vault)(
      `DATABASE_URL=postgres://app:s3cr3t-Pa55@db.northwind.test/crm\nSTRIPE_SECRET_KEY=${samples.stripe}\nNORTHWIND=nw_live_7f3a9c21e5b84d06\nAPP_NAME=northwind-crm`,
    );

    expect(result).toEqual({
      text: "DATABASE_URL=postgres://app:[hidden secret]@db.northwind.test/crm\nSTRIPE_SECRET_KEY=[hidden secret]\nNORTHWIND=[hidden secret NORTHWIND_CRM_KEY]\nAPP_NAME=northwind-crm",
      hidden: 3,
    });
  });
});
