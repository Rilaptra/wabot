import React, { useState } from "react";
import { Button } from "../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";

export default function ImageConverterPage({
  initialBotStatus,
}: {
  initialBotStatus: string;
}) {
  const [files, setFiles] = useState<FileList | null>(null);
  const [toFormat, setToFormat] = useState("webp");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [botStatus] = useState(initialBotStatus);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!files || files.length === 0) {
      alert("Please select at least one image.");
      return;
    }
    setIsLoading(true);
    setResult(null);

    const imagePromises = Array.from(files).map((file) => {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () =>
          resolve({
            name: file.name,
            data: (reader.result as string).split(",")[1],
          });
        reader.onerror = (error) => reject(error);
      });
    });

    try {
      const imagePayloads = await Promise.all(imagePromises);
      const response = await fetch("/api/image/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ images: imagePayloads, toFormat }),
      });
      const data = await response.json();
      setResult(data);
    } catch (error) {
      console.error("Conversion failed:", error);
      alert("An error occurred during conversion.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-4 sm:p-8 flex items-center justify-center min-h-screen">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-2xl">Image Converter 🖼️</CardTitle>
          <CardDescription>
            Convert images to WEBP, PNG, or JPEG. Bot:
            <span
              className={
                botStatus === "open"
                  ? "text-green-400 font-bold"
                  : "text-yellow-400 font-bold"
              }
            >
              {" "}
              {botStatus.charAt(0).toUpperCase() + botStatus.slice(1)}
            </span>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit}>
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="picture">Select Images</Label>
                <Input
                  id="picture"
                  type="file"
                  multiple
                  onChange={(e) => setFiles(e.target.files)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="format">Convert to:</Label>
                <select
                  id="format"
                  value={toFormat}
                  onChange={(e) => setToFormat(e.target.value)}
                  className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-transparent px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <option value="webp">WEBP</option>
                  <option value="png">PNG</option>
                  <option value="jpeg">JPEG</option>
                </select>
              </div>
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Converting..." : "Convert Now"}
              </Button>
            </div>
          </form>
          {result && (
            <div className="mt-4 pt-4 border-t">
              <h3 className="font-semibold mb-2">Conversion Results:</h3>
              <pre className="mt-2 w-full rounded-md bg-slate-900 p-4 text-sm text-slate-100 overflow-x-auto">
                <code>{JSON.stringify(result.data, null, 2)}</code>
              </pre>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
