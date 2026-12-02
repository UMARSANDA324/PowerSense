import fs from "fs";
import readline from "readline";

const rl = readline.createInterface({
  input: fs.createReadStream("C:/Users/User/.gemini/antigravity/brain/4ad275bc-6040-4dd3-8477-2873580d7293/.system_generated/logs/transcript_full.jsonl"),
  crlfDelay: Infinity
});

rl.on("line", (line) => {
  try {
    const obj = JSON.parse(line);
    if (obj.media && obj.media.length > 0) {
      console.log(`Step ${obj.step_index} has media:`, JSON.stringify(obj.media, null, 2));
    }
  } catch(e){}
});
