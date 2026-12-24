
const API_URL = "http://127.0.0.1:5050";

let selectedFiles = [];
let questions = [];
let currentQuestionIndex = 0;
let userAnswers = {};
let verificationCache = {};
let testStarted = false;
let testFinished = false;

// ------------------------------------
// DOM ELEMENTS
// ------------------------------------

const questionFile = document.getElementById("questionFile");
const dropZone = document.getElementById("dropZone");
const filePreview = document.getElementById("filePreview");
const fileCount = document.getElementById("fileCount");
const fileSummary = document.getElementById("fileSummary");
const fileList = document.getElementById("fileList");
const removeFile = document.getElementById("removeFile");
const uploadBtn = document.getElementById("uploadBtn");
const uploadStatus = document.getElementById("uploadStatus");


// ------------------------------------
// GENERAL HELPERS
// ------------------------------------

function showStatus(message, type = "info") {
    if (!uploadStatus) return;

    uploadStatus.textContent = message;
    uploadStatus.className = `upload-status ${type}`;
}

function createElement(tag, className, text = "") {
    const element = document.createElement(tag);

    if (className) element.className = className;
    if (text !== "") element.textContent = text;

    return element;
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function formatFileSize(bytes) {
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeText(value) {
    return String(value ?? "").trim().toLowerCase();
}

function getOptionText(question, index) {
    const option = question.options?.[index];

    if (typeof option === "string") return option;

    return option?.text || option?.option || "";
}


// ------------------------------------
// FILE UPLOAD
// ------------------------------------

if (questionFile) {
    questionFile.addEventListener("change", event => {
        addFiles(Array.from(event.target.files || []));
        questionFile.value = "";
    });
}

function addFiles(files) {
    const allowedTypes = [
        "application/pdf",
        "image/jpeg",
        "image/png"
    ];

    const validFiles = [];

    for (const file of files) {
        const extension = file.name.split(".").pop().toLowerCase();

        const validExtension = ["pdf", "jpg", "jpeg", "png"].includes(extension);
        const validType = allowedTypes.includes(file.type);

        if (!validExtension && !validType) {
            alert(`${file.name} is not a supported file.`);
            continue;
        }

        if (file.size > 15 * 1024 * 1024) {
            alert(`${file.name} is larger than 15 MB.`);
            continue;
        }

        if (
            selectedFiles.some(existing =>
                existing.name === file.name &&
                existing.size === file.size &&
                existing.lastModified === file.lastModified
            )
        ) {
            continue;
        }

        validFiles.push(file);
    }

    if (selectedFiles.length + validFiles.length > 20) {
        alert("You can upload a maximum of 20 files.");
        return;
    }

    selectedFiles.push(...validFiles);
    renderFileList();
}

function renderFileList() {
    if (!filePreview || !fileList) return;

    fileList.innerHTML = "";

    if (selectedFiles.length === 0) {
        filePreview.classList.add("hidden");
        uploadBtn.disabled = true;
        return;
    }

    filePreview.classList.remove("hidden");
    uploadBtn.disabled = false;

    fileCount.textContent = `${selectedFiles.length} Files Selected`;

    const totalSize = selectedFiles.reduce(
        (total, file) => total + file.size,
        0
    );

    fileSummary.textContent =
        `Total size: ${formatFileSize(totalSize)}`;

    selectedFiles.forEach((file, index) => {
        const item = createElement("div", "file-item");

        const icon = createElement(
            "div",
            "file-icon",
            file.name.toLowerCase().endsWith(".pdf") ? "📄" : "🖼️"
        );

        const details = createElement("div", "file-details");

        const name = createElement("strong", "", file.name);
        const size = createElement(
            "small",
            "",
            formatFileSize(file.size)
        );

        details.append(name, size);

        const removeButton = createElement("button", "file-remove", "✕");
        removeButton.type = "button";
        removeButton.addEventListener("click", () => {
            selectedFiles.splice(index, 1);
            renderFileList();
        });

        item.append(icon, details, removeButton);
        fileList.appendChild(item);
    });
}

if (removeFile) {
    removeFile.addEventListener("click", () => {
        selectedFiles = [];
        renderFileList();
        showStatus("");
    });
}


// ------------------------------------
// DRAG AND DROP
// ------------------------------------

if (dropZone) {
    ["dragenter", "dragover"].forEach(eventName => {
        dropZone.addEventListener(eventName, event => {
            event.preventDefault();
            dropZone.classList.add("drag-active");
        });
    });

    ["dragleave", "drop"].forEach(eventName => {
        dropZone.addEventListener(eventName, event => {
            event.preventDefault();
            dropZone.classList.remove("drag-active");
        });
    });

    dropZone.addEventListener("drop", event => {
        addFiles(Array.from(event.dataTransfer.files || []));
    });
}


// ------------------------------------
// UPLOAD AND SCAN PAPER
// ------------------------------------

if (uploadBtn) {
    uploadBtn.addEventListener("click", scanPaper);
}

async function scanPaper() {
    if (selectedFiles.length === 0) {
        showStatus("Please select your question paper first.", "error");
        return;
    }

    const formData = new FormData();

    selectedFiles.forEach(file => {
        formData.append("questionFiles", file);
    });

    uploadBtn.disabled = true;
    uploadBtn.textContent = "Scanning Your Paper...";

    showStatus("AI is extracting questions. Please wait...", "info");

    try {
        const response = await fetch(`${API_URL}/api/scan-paper`, {
            method: "POST",
            body: formData
        });

        const data = await response.json();

        if (!response.ok || data.success === false) {
            throw new Error(data.message || "Paper scanning failed.");
        }

        const extracted = Array.isArray(data.questions)
            ? data.questions
            : data.data?.questions;

        if (!Array.isArray(extracted) || extracted.length === 0) {
            throw new Error("No questions were extracted from your files.");
        }

        questions = extracted.map((question, index) => ({
            ...question,
            id: question.id ?? index + 1,
            question: question.question || question.text || "",
            options: normalizeOptions(question.options),
            answer: question.answer ?? question.correctAnswer ?? null,
            explanation: question.explanation || "",
            answerSource: question.answerSource || (
                question.answer || question.correctAnswer
                    ? "Uploaded Answer Key"
                    : "Not Available"
            ),
            verified: false,
            verifiedCorrectIndex: null,
            verificationError: false
        }));

        questions = questions.filter(question =>
            question.question && question.options.length >= 2
        );

        if (questions.length === 0) {
            throw new Error("No valid multiple-choice questions were found.");
        }

        userAnswers = {};
        verificationCache = {};

        showStatus(
            `${questions.length} questions extracted successfully!`,
            "success"
        );

        setTimeout(() => {
            renderQuestionReview();
        }, 700);

    } catch (error) {
        console.error("Scan error:", error);
        showStatus(error.message || "Something went wrong.", "error");

    } finally {
        uploadBtn.disabled = selectedFiles.length === 0;
        uploadBtn.textContent = "Upload & Continue →";
    }
}

function normalizeOptions(options) {
    if (!Array.isArray(options)) return [];

    return options.map(option => {
        if (typeof option === "string") return option;

        return option?.text || option?.option || "";
    }).filter(Boolean);
}


// ------------------------------------
// ANSWER KEY CONVERSION
// ------------------------------------

function getCorrectIndex(question) {
    const answer = question.answer;

    if (answer === null || answer === undefined || answer === "") {
        return null;
    }

    if (typeof answer === "number") {
        if (
            Number.isInteger(answer) &&
            answer >= 0 &&
            answer < question.options.length
        ) {
            return answer;
        }

        if (
            Number.isInteger(answer) &&
            answer >= 1 &&
            answer <= question.options.length
        ) {
            return answer - 1;
        }
    }

    const value = normalizeText(answer);

    const letterMatch = value.match(/^(?:option\s*)?([a-z])$/i);

    if (letterMatch) {
        const index = letterMatch[1].toUpperCase().charCodeAt(0) - 65;

        if (index >= 0 && index < question.options.length) {
            return index;
        }
    }

    const numberMatch = value.match(/^(?:option\s*)?([1-9]\d*)$/);

    if (numberMatch) {
        const index = Number(numberMatch[1]) - 1;

        if (index >= 0 && index < question.options.length) {
            return index;
        }
    }

    const exactMatch = question.options.findIndex(option =>
        normalizeText(option) === value
    );

    return exactMatch >= 0 ? exactMatch : null;
}


// ------------------------------------
// REVIEW MODE
// ------------------------------------

function renderQuestionReview() {
    const main = document.querySelector(".main-container");

    if (!main) return;

    main.innerHTML = "";

    const section = createElement("section", "review-section");

    const heading = createElement("div", "review-heading");

    heading.append(
        createElement("span", "hero-badge", "✦ REVIEW MODE"),
        createElement("h1", "", "Review Your Questions"),
        createElement(
            "p",
            "",
            "Check extracted questions and correct answers before starting your mock test."
        ),
        createElement(
            "div",
            "review-count",
            `${questions.length} Questions Extracted`
        )
    );

    // Sticky top action bar
    const topBar = createElement("div", "review-topbar");

    const topInfo = createElement("div", "review-topbar-info");
    topInfo.append(
        createElement("strong", "", "Ready to start?"),
        createElement("small", "", "Skip editing and start your test instantly.")
    );

    const topStartButton = createElement(
        "button",
        "start-test-btn",
        "Start Test Now →"
    );

    topStartButton.type = "button";
    topStartButton.addEventListener("click", startMockTest);

    topBar.append(topInfo, topStartButton);

    section.append(heading, topBar);

    const questionContainer = createElement(
        "div",
        "review-question-list"
    );

    questions.forEach((question, index) => {
        const card = createElement("div", "review-question-card");

        const cardHeader = createElement("div", "review-card-header");

        cardHeader.append(
            createElement("span", "question-number", `QUESTION ${index + 1}`),
            createElement("span", "question-original-id", `ID: ${question.id}`)
        );

        const questionText = createElement(
            "h3",
            "review-question-text",
            question.question
        );

        const optionsContainer = createElement("div", "review-options");

        question.options.forEach((option, optionIndex) => {
            const optionRow = createElement("label", "review-option");

            const radio = document.createElement("input");
            radio.type = "radio";
            radio.name = `answer-${index}`;
            radio.checked = getCorrectIndex(question) === optionIndex;

            radio.addEventListener("change", () => {
                question.answer = optionIndex;
                question.answerSource = "Manually Edited";
                renderQuestionReview();
            });

            const optionLabel = createElement(
                "span",
                "review-option-letter",
                String.fromCharCode(65 + optionIndex)
            );

            const optionText = createElement("span", "review-option-text", option);

            optionRow.append(radio, optionLabel, optionText);
            optionsContainer.appendChild(optionRow);
        });

        const answerLabel = createElement(
            "p",
            "review-answer-label",
            "Select the correct answer (if known):"
        );

        const answerSelect = document.createElement("select");
        answerSelect.className = "review-answer-select";

        const unknownOption = document.createElement("option");
        unknownOption.value = "";
        unknownOption.textContent = "Not provided / Unknown";
        answerSelect.appendChild(unknownOption);

        question.options.forEach((option, optionIndex) => {
            const optionElement = document.createElement("option");
            optionElement.value = optionIndex;
            optionElement.textContent =
                `${String.fromCharCode(65 + optionIndex)}. ${option}`;

            answerSelect.appendChild(optionElement);
        });

        const currentCorrectIndex = getCorrectIndex(question);

        answerSelect.value = currentCorrectIndex === null
            ? ""
            : String(currentCorrectIndex);

        answerSelect.addEventListener("change", () => {
            question.answer = answerSelect.value === ""
                ? null
                : Number(answerSelect.value);

            question.answerSource = question.answer === null
                ? "Not Available"
                : "Manually Edited";

            renderQuestionReview();
        });

        const source = createElement(
            "small",
            "review-source",
            `Answer source: ${question.answerSource}`
        );

        card.append(
            cardHeader,
            questionText,
            optionsContainer,
            answerLabel,
            answerSelect,
            source
        );

        questionContainer.appendChild(card);
    });

    const bottomActions = createElement("div", "review-bottom-actions");

    const startButton = createElement(
        "button",
        "upload-btn",
        "Save Changes & Start Mock Test →"
    );

    startButton.type = "button";
    startButton.addEventListener("click", startMockTest);

    bottomActions.appendChild(startButton);

    section.append(questionContainer, bottomActions);
    main.appendChild(section);

    window.scrollTo({ top: 0, behavior: "smooth" });
}


// ------------------------------------
// START MOCK TEST
// ------------------------------------

function startMockTest() {
    if (!questions.length) {
        alert("No questions available. Please upload a question paper.");
        return;
    }

    const invalidQuestion = questions.find(question =>
        !question.question || question.options.length < 2
    );

    if (invalidQuestion) {
        alert("Some questions are incomplete. Please review them.");
        return;
    }

    testStarted = true;
    testFinished = false;
    currentQuestionIndex = 0;

    userAnswers = {};
    verificationCache = {};

    renderMockTest();
}


// ------------------------------------
// MOCK TEST SCREEN
// ------------------------------------

function renderMockTest() {
    const main = document.querySelector(".main-container");

    if (!main) return;

    main.innerHTML = "";

    const section = createElement("section", "mock-test-container");

    const header = createElement("div", "mock-test-header");

    header.append(
        createElement("span", "hero-badge", "✦ MOCK TEST"),
        createElement("h1", "", "Your Exam Starts Now"),
        createElement(
            "p",
            "",
            "Select an answer to get feedback and AI verification."
        )
    );

    const progress = createElement("div", "question-progress");

    const progressText = createElement(
        "span",
        "",
        `Question ${currentQuestionIndex + 1} of ${questions.length}`
    );

    const progressTrack = createElement("div", "progress-track");
    const progressFill = createElement("div", "progress-fill");

    progressFill.style.width =
        `${((currentQuestionIndex + 1) / questions.length) * 100}%`;

    progressTrack.appendChild(progressFill);
    progress.append(progressText, progressTrack);

    const question = questions[currentQuestionIndex];

    const card = createElement("div", "test-question-card");

    card.append(
        createElement(
            "span",
            "question-number",
            `QUESTION ${currentQuestionIndex + 1}`
        ),
        createElement("h2", "test-question-text", question.question)
    );

    const optionGrid = createElement("div", "options-grid");

    question.options.forEach((option, index) => {
        const optionButton = createElement(
            "button",
            "answer-option",
            ""
        );

        optionButton.type = "button";

        const letter = createElement(
            "span",
            "option-letter",
            String.fromCharCode(65 + index)
        );

        const text = createElement("span", "option-text", option);

        optionButton.append(letter, text);

        const selectedAnswer = userAnswers[question.id];

        if (selectedAnswer !== undefined) {
            optionButton.disabled = true;

            if (selectedAnswer === index) {
                optionButton.classList.add("selected");
            }

            const correctIndex = getDisplayedCorrectIndex(question);

            if (correctIndex !== null && index === correctIndex) {
                optionButton.classList.add("correct");
            }

            if (
                selectedAnswer === index &&
                correctIndex !== null &&
                selectedAnswer !== correctIndex
            ) {
                optionButton.classList.add("wrong");
            }

            if (
                correctIndex !== null &&
                index === correctIndex &&
                selectedAnswer !== correctIndex
            ) {
                optionButton.classList.add("correct");
            }
        } else {
            optionButton.addEventListener("click", () => {
                selectAnswer(question, index);
            });
        }

        optionGrid.appendChild(optionButton);
    });

    card.appendChild(optionGrid);

    const feedbackArea = createElement("div", "answer-feedback");

    if (userAnswers[question.id] !== undefined) {
        renderFeedback(question, feedbackArea);
    } else {
        feedbackArea.appendChild(
            createElement(
                "p",
                "feedback-hint",
                "Choose an option to check your answer."
            )
        );
    }

    card.appendChild(feedbackArea);

    const navigation = createElement("div", "test-navigation");

    const previousButton = createElement(
        "button",
        "secondary-btn",
        "← Previous"
    );

    previousButton.type = "button";
    previousButton.disabled = currentQuestionIndex === 0;
    previousButton.addEventListener("click", () => {
        currentQuestionIndex--;
        renderMockTest();
    });

    const nextButton = createElement(
        "button",
        "upload-btn",
        currentQuestionIndex === questions.length - 1
            ? "Finish Test →"
            : "Next Question →"
    );

    nextButton.type = "button";

    nextButton.addEventListener("click", () => {
        if (currentQuestionIndex === questions.length - 1) {
            finishTest();
        } else {
            currentQuestionIndex++;
            renderMockTest();
        }
    });

    navigation.append(previousButton, nextButton);

    section.append(header, progress, card, navigation);
    main.appendChild(section);

    window.scrollTo({ top: 0, behavior: "smooth" });
}


// ------------------------------------
// GET DISPLAYED CORRECT ANSWER
// ------------------------------------

function getDisplayedCorrectIndex(question) {
    // Uploaded or manually selected answer key takes priority.
    const officialIndex = getCorrectIndex(question);

    if (officialIndex !== null) return officialIndex;

    if (question.verified && question.verifiedCorrectIndex !== null) {
        return question.verifiedCorrectIndex;
    }

    return null;
}


// ------------------------------------
// SELECT ANSWER AND VERIFY
// ------------------------------------

async function selectAnswer(question, selectedIndex) {
    if (userAnswers[question.id] !== undefined) return;

    userAnswers[question.id] = selectedIndex;

    renderMockTest();

    const officialIndex = getCorrectIndex(question);

    // If the uploaded paper already has an answer key,
    // use it as the source of truth.
    if (officialIndex !== null) {
        return;
    }

    await verifyQuestion(question);
}


// ------------------------------------
// AI ANSWER VERIFICATION
// ------------------------------------

async function verifyQuestion(question) {
    if (verificationCache[question.id]) return;

    verificationCache[question.id] = true;
    question.verificationError = false;

    const feedbackArea = document.querySelector(".answer-feedback");

    if (feedbackArea) {
        feedbackArea.innerHTML = "";
        feedbackArea.appendChild(
            createElement("p", "verify-status", "🧠 AI is checking your answer...")
        );
    }

    try {
        const response = await fetch(`${API_URL}/api/verify-answer`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                question: question.question,
                options: question.options
            })
        });

        const data = await response.json();

        if (!response.ok || data.success === false) {
            throw new Error(data.message || "AI verification failed.");
        }

        question.verified = data.verified === true;

        question.verifiedCorrectIndex =
            data.verified === true &&
            Number.isInteger(data.correctIndex)
                ? data.correctIndex
                : null;

        question.explanation = data.explanation || "";
        question.confidence = data.confidence ?? null;
        question.caution = data.caution || "";

        question.answerSource = data.verified
            ? "AI Verified (Not Official)"
            : "AI Could Not Verify";

    } catch (error) {
        console.error("Verification error:", error);

        question.verified = false;
        question.verifiedCorrectIndex = null;
        question.verificationError = true;
        question.explanation = "";
        question.answerSource = "Verification Failed";

    } finally {
        renderMockTest();
    }
}


// ------------------------------------
// ANSWER FEEDBACK
// ------------------------------------

function renderFeedback(question, container) {
    const selectedIndex = userAnswers[question.id];
    const officialIndex = getCorrectIndex(question);

    if (officialIndex !== null) {
        const isCorrect = selectedIndex === officialIndex;

        container.appendChild(
            createElement(
                "div",
                isCorrect ? "feedback-correct" : "feedback-wrong",
                isCorrect
                    ? "✓ Correct Answer!"
                    : "✕ Incorrect Answer"
            )
        );

        container.appendChild(
            createElement(
                "p",
                "correct-answer-text",
                `Correct Answer: ${String.fromCharCode(65 + officialIndex)}. ${getOptionText(question, officialIndex)}`
            )
        );

        container.appendChild(
            createElement(
                "small",
                "source-label",
                `Source: ${question.answerSource || "Uploaded Answer Key"}`
            )
        );

        const detailsButton = createElement(
            "button",
            "details-btn",
            "HOW / DETAILS ↓"
        );

        detailsButton.type = "button";

        const detailsPanel = createElement("div", "explanation-panel hidden");

        detailsPanel.textContent = question.explanation ||
            "The answer is based on the uploaded or manually selected answer key. No separate explanation is available.";

        detailsButton.addEventListener("click", () => {
            detailsPanel.classList.toggle("hidden");
            detailsButton.textContent = detailsPanel.classList.contains("hidden")
                ? "HOW / DETAILS ↓"
                : "HIDE DETAILS ↑";
        });

        container.append(detailsButton, detailsPanel);
        return;
    }

    if (question.verified && question.verifiedCorrectIndex !== null) {
        const correctIndex = question.verifiedCorrectIndex;
        const isCorrect = selectedIndex === correctIndex;

        container.appendChild(
            createElement(
                "div",
                isCorrect ? "feedback-correct" : "feedback-wrong",
                isCorrect
                    ? "✓ AI Verified: Correct Answer!"
                    : "✕ AI Verified: Your Answer Is Incorrect"
            )
        );

        container.appendChild(
            createElement(
                "p",
                "correct-answer-text",
                `AI Correct Answer: ${String.fromCharCode(65 + correctIndex)}. ${getOptionText(question, correctIndex)}`
            )
        );

        container.appendChild(
            createElement(
                "small",
                "source-label",
                `Source: AI Verified · Not an official answer key`
            )
        );

        if (question.confidence !== null) {
            container.appendChild(
                createElement(
                    "small",
                    "confidence-label",
                    `Confidence: ${question.confidence}`
                )
            );
        }

        if (question.caution) {
            container.appendChild(
                createElement("p", "verification-caution", question.caution)
            );
        }

        const detailsButton = createElement(
            "button",
            "details-btn",
            "HOW / DETAILS ↓"
        );

        const detailsPanel = createElement(
            "div",
            "explanation-panel hidden"
        );

        detailsPanel.textContent =
            question.explanation || "No explanation was returned.";

        detailsButton.type = "button";

        detailsButton.addEventListener("click", () => {
            detailsPanel.classList.toggle("hidden");
            detailsButton.textContent = detailsPanel.classList.contains("hidden")
                ? "HOW / DETAILS ↓"
                : "HIDE DETAILS ↑";
        });

        container.append(detailsButton, detailsPanel);
        return;
    }

    if (question.verificationError) {
        container.appendChild(
            createElement(
                "div",
                "feedback-warning",
                "⚠ AI verification could not be completed."
            )
        );
    } else {
        container.appendChild(
            createElement(
                "div",
                "feedback-warning",
                "⚠ AI could not confidently verify this answer. It will not be marked wrong."
            )
        );
    }

    const retryButton = createElement(
        "button",
        "details-btn",
        "Retry AI Verification ↻"
    );

    retryButton.type = "button";

    retryButton.addEventListener("click", async () => {
        verificationCache[question.id] = false;
        question.verificationError = false;
        question.verified = false;
        question.verifiedCorrectIndex = null;

        await verifyQuestion(question);
    });

    container.appendChild(retryButton);
}


// ------------------------------------
// FINISH TEST
// ------------------------------------

function finishTest() {
    testFinished = true;
    renderResultReport();
}


// ------------------------------------
// RESULT REPORT
// ------------------------------------

function renderResultReport() {
    const main = document.querySelector(".main-container");

    if (!main) return;

    main.innerHTML = "";

    let correct = 0;
    let wrong = 0;
    let unanswered = 0;
    let unverified = 0;

    questions.forEach(question => {
        const selected = userAnswers[question.id];
        const correctIndex = getDisplayedCorrectIndex(question);

        if (selected === undefined) {
            unanswered++;
        } else if (correctIndex === null) {
            unverified++;
        } else if (selected === correctIndex) {
            correct++;
        } else {
            wrong++;
        }
    });

    const attempted = correct + wrong + unverified;
    const percentage = questions.length
        ? Math.round((correct / questions.length) * 100)
        : 0;

    const section = createElement("section", "result-section");

    section.append(
        createElement("span", "hero-badge", "✦ TEST COMPLETED"),
        createElement("h1", "", "Your Performance Report"),
        createElement(
            "p",
            "",
            "Here is your mock test performance summary."
        )
    );

    const scoreCard = createElement("div", "result-score-card");

    scoreCard.append(
        createElement("span", "score-label", "YOUR SCORE"),
        createElement("h2", "score-number", `${percentage}%`),
        createElement(
            "p",
            "score-description",
            `${correct} correct out of ${questions.length} total questions`
        )
    );

    const stats = createElement("div", "report-stats");

    const statData = [
        ["Correct", correct, "stat-correct"],
        ["Wrong", wrong, "stat-wrong"],
        ["Unanswered", unanswered, "stat-unanswered"],
        ["Unverified", unverified, "stat-unverified"]
    ];

    statData.forEach(([label, value, className]) => {
        const stat = createElement("div", `report-stat ${className}`);

        stat.append(
            createElement("span", "stat-value", value),
            createElement("span", "stat-label", label)
        );

        stats.appendChild(stat);
    });

    const resultNote = createElement(
        "p",
        "result-note",
        `${attempted} questions attempted. Unverified answers are not counted as correct or wrong.`
    );

    const reviewButton = createElement(
        "button",
        "secondary-btn",
        "Review Answers"
    );

    reviewButton.type = "button";
    reviewButton.addEventListener("click", renderAnswerReview);

    const restartButton = createElement(
        "button",
        "upload-btn",
        "Create Another Mock Test ↻"
    );

    restartButton.type = "button";
    restartButton.addEventListener("click", resetApplication);

    section.append(
        scoreCard,
        stats,
        resultNote,
        reviewButton,
        restartButton
    );

    main.appendChild(section);

    window.scrollTo({ top: 0, behavior: "smooth" });
}


// ------------------------------------
// REVIEW FINAL ANSWERS
// ------------------------------------

function renderAnswerReview() {
    const main = document.querySelector(".main-container");

    if (!main) return;

    main.innerHTML = "";

    const section = createElement("section", "review-section");

    section.append(
        createElement("span", "hero-badge", "✦ ANSWER REVIEW"),
        createElement("h1", "", "Your Answer Review")
    );

    questions.forEach((question, index) => {
        const card = createElement("div", "review-question-card");

        const selected = userAnswers[question.id];
        const correctIndex = getDisplayedCorrectIndex(question);

        card.append(
            createElement("span", "question-number", `QUESTION ${index + 1}`),
            createElement("h3", "", question.question)
        );

        question.options.forEach((option, optionIndex) => {
            const row = createElement("div", "answer-review-option");

            if (optionIndex === correctIndex) {
                row.classList.add("correct");
            }

            if (
                selected === optionIndex &&
                correctIndex !== null &&
                selected !== correctIndex
            ) {
                row.classList.add("wrong");
            }

            if (selected === optionIndex && correctIndex === null) {
                row.classList.add("selected");
            }

            row.textContent =
                `${String.fromCharCode(65 + optionIndex)}. ${option}`;

            card.appendChild(row);
        });

        if (selected === undefined) {
            card.appendChild(
                createElement("p", "feedback-warning", "Not answered.")
            );
        } else if (correctIndex === null) {
            card.appendChild(
                createElement("p", "feedback-warning", "Answer could not be verified.")
            );
        } else {
            card.appendChild(
                createElement(
                    "p",
                    selected === correctIndex
                        ? "feedback-correct"
                        : "feedback-wrong",
                    selected === correctIndex
                        ? "Correct"
                        : "Incorrect"
                )
            );
        }

        if (question.explanation) {
            const details = createElement(
                "div",
                "explanation-panel",
                question.explanation
            );

            card.appendChild(details);
        }

        section.appendChild(card);
    });

    const backButton = createElement(
        "button",
        "upload-btn",
        "Back to Result Report"
    );

    backButton.type = "button";
    backButton.addEventListener("click", renderResultReport);

    section.appendChild(backButton);
    main.appendChild(section);

    window.scrollTo({ top: 0, behavior: "smooth" });
}


// ------------------------------------
// RESET APPLICATION
// ------------------------------------

function resetApplication() {
    selectedFiles = [];
    questions = [];
    userAnswers = {};
    verificationCache = {};

    currentQuestionIndex = 0;
    testStarted = false;
    testFinished = false;

    const main = document.querySelector(".main-container");

    if (main) {
        window.location.reload();
    }
}


// ------------------------------------
// BACKEND CONNECTION CHECK
// ------------------------------------

async function checkBackend() {
    try {
        const response = await fetch(`${API_URL}/api/health`);

        if (!response.ok) {
            throw new Error("Backend unavailable");
        }

        console.log("EXAMPRO AI backend connected successfully.");
    } catch (error) {
        console.warn(
            "Backend connection unavailable. Start the backend server.",
            error
        );
    }
}

checkBackend();

console.log("EXAMPRO AI frontend loaded successfully.");
