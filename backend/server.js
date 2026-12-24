
const express = require("express");
const cors = require("cors");
const multer = require("multer");
require("dotenv").config();

const { GoogleGenerativeAI } = require("@google/generative-ai");

const app = express();
const PORT = process.env.PORT || 5050;

app.use(cors());
app.use(express.json({ limit: "2mb" }));

if (!process.env.GEMINI_API_KEY) {
    console.error("GEMINI_API_KEY missing in .env");
}

const genAI = new GoogleGenerativeAI(
    process.env.GEMINI_API_KEY
);

const MODEL_NAME = "gemini-3.5-flash-lite";

const model = genAI.getGenerativeModel({
    model: MODEL_NAME
});

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 15 * 1024 * 1024,
        files: 20
    },
    fileFilter: (req, file, cb) => {
        const allowed = [
            "application/pdf",
            "image/jpeg",
            "image/png"
        ];

        if (allowed.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error("Only PDF, JPG, JPEG and PNG files are allowed."));
        }
    }
});

function extractJSON(text) {
    const cleaned = text
        .replace(/```json/gi, "")
        .replace(/```/g, "")
        .trim();

    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");

    if (start === -1 || end === -1) {
        throw new Error("Gemini returned invalid JSON.");
    }

    return JSON.parse(cleaned.slice(start, end + 1));
}

app.get("/", (req, res) => {
    res.send("EXAMPRO AI Backend is Running!");
});

app.get("/api/health", (req, res) => {
    res.json({
        success: true,
        message: "Backend connected successfully"
    });
});


/* =====================================
   SCAN QUESTION PAPERS
===================================== */

app.post(
    "/api/scan-paper",
    upload.array("questionFiles", 20),
    async (req, res) => {
        try {
            const files = req.files || [];

            if (!files.length) {
                return res.status(400).json({
                    success: false,
                    message: "Please upload at least one file."
                });
            }

            const totalSize = files.reduce(
                (sum, file) => sum + file.size,
                0
            );

            if (totalSize > 25 * 1024 * 1024) {
                return res.status(400).json({
                    success: false,
                    message: "Total upload size must be below 25 MB."
                });
            }

            const prompt = `
You are a question-paper OCR system.

Extract ONLY questions that exist in the uploaded documents.

Rules:
- Do not create new questions.
- Preserve original wording and numbering.
- Extract all options in their original order.
- If an answer key is visible, extract its answer.
- Never guess an answer.
- If no answer is visible, correctAnswer must be null.
- Mention unclear OCR text in reviewNote.
- Combine all uploaded files in their original order.

Return ONLY JSON:

{
  "questions": [
    {
      "number": 1,
      "question": "Question text",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctAnswer": null,
      "answerSource": "not_provided",
      "reviewNote": ""
    }
  ]
}

answerSource must be:
"provided_answer_key" or "not_provided".
`;

            const fileParts = files.map(file => ({
                inlineData: {
                    data: file.buffer.toString("base64"),
                    mimeType: file.mimetype
                }
            }));

            const result = await model.generateContent([
                prompt,
                ...fileParts
            ]);

            const parsed = extractJSON(
                result.response.text()
            );

            if (!Array.isArray(parsed.questions)) {
                throw new Error("Questions could not be extracted.");
            }

            res.json({
                success: true,
                message: "Question paper scanned successfully.",
                uploadedFiles: files.length,
                totalQuestions: parsed.questions.length,
                questions: parsed.questions
            });

        } catch (error) {
            console.error("Scanning Error:", error);

            res.status(500).json({
                success: false,
                message: "Scanning failed.",
                error: error.message
            });
        }
    }
);


/* =====================================
   VERIFY ANSWER + EXPLANATION
===================================== */

app.post("/api/verify-answer", async (req, res) => {
    try {
        const { question, options } = req.body;

        if (
            typeof question !== "string" ||
            !question.trim() ||
            !Array.isArray(options) ||
            options.length < 2
        ) {
            return res.status(400).json({
                success: false,
                message: "A question and at least two options are required."
            });
        }

        const prompt = `
You are an educational answer-verification assistant.

Solve the following multiple-choice question independently.

QUESTION:
${question}

OPTIONS:
${options.map((option, index) =>
    `${String.fromCharCode(65 + index)}. ${option}`
).join("\n")}

Instructions:
1. Select the most accurate answer.
2. Do not assume an answer just because an option looks familiar.
3. Explain the reasoning clearly in simple language.
4. If the question is ambiguous, incomplete, or cannot be reliably answered, set "verified" to false.
5. Do not invent sources or citations.
6. Return only valid JSON.

Required format:
{
  "verified": true,
  "correctIndex": 0,
  "correctAnswer": "Option text",
  "explanation": "Detailed explanation",
  "confidence": "high",
  "caution": ""
}

correctIndex is zero-based.
If you cannot reliably determine the answer:
{
  "verified": false,
  "correctIndex": null,
  "correctAnswer": null,
  "explanation": "Why the answer cannot be verified",
  "confidence": "low",
  "caution": "Question needs manual review"
}
`;

        const result = await model.generateContent(prompt);

        const answer = extractJSON(
            result.response.text()
        );

        if (
            typeof answer.verified !== "boolean" ||
            (answer.verified &&
                (!Number.isInteger(answer.correctIndex) ||
                 answer.correctIndex < 0 ||
                 answer.correctIndex >= options.length))
        ) {
            throw new Error("Gemini returned an invalid answer.");
        }

        res.json({
            success: true,
            verified: answer.verified,
            correctIndex: answer.verified
                ? answer.correctIndex
                : null,
            correctAnswer: answer.correctAnswer || null,
            explanation: answer.explanation || "",
            confidence: answer.confidence || "unknown",
            caution: answer.caution || "",
            answerSource: "AI"
        });

    } catch (error) {
        console.error("Answer Verification Error:", error);

        res.status(500).json({
            success: false,
            message: "Answer verification failed.",
            error: error.message
        });
    }
});


/* =====================================
   ERROR HANDLER
===================================== */

app.use((error, req, res, next) => {
    console.error("Server Error:", error);

    res.status(400).json({
        success: false,
        message: error.message || "Request failed."
    });
});


app.listen(PORT, () => {
    console.log(`EXAMPRO AI running at http://127.0.0.1:${PORT}`);
});
