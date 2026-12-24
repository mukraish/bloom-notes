import { describe, expect, it } from "vitest";
import { ollamaAddress, onThisMac } from "./ollamaAddress";

describe("the Ollama address", () => {
  it("gets http:// and the port when only an IP or name is typed", () => {
    expect(ollamaAddress("192.168.1.20")).toBe("http://192.168.1.20:11434");
    expect(ollamaAddress(" desktop.local/ ")).toBe("http://desktop.local:11434");
    expect(ollamaAddress("desktop.local:8080")).toBe("http://desktop.local:8080");
    expect(ollamaAddress("fe80::1")).toBe("http://[fe80::1]:11434");
    expect(ollamaAddress("http://localhost:11434/")).toBe("http://localhost:11434");
    expect(ollamaAddress("")).toBe("");
  });

  it("knows this Mac from another computer", () => {
    expect(onThisMac("http://localhost:11434")).toBe(true);
    expect(onThisMac("127.0.0.1")).toBe(true);
    expect(onThisMac("localhost")).toBe(true);
    expect(onThisMac("192.168.1.20")).toBe(false);
    expect(onThisMac("http://localhost.evil.com:11434")).toBe(false);
  });
});
