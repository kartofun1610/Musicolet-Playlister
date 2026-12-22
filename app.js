let musicLibrary = [];
let finalPaths = [];
let currentSearchResults = [];
const audioExtensions = ['.mp3', '.flac', '.m4a', '.ogg', '.wav', '.aac', '.opus'];

const apiKeyInput = document.getElementById('apiKey');
const basePathInput = document.getElementById('basePath');
const modelSelect = document.getElementById('modelSelect');

apiKeyInput.value = localStorage.getItem('gemini_api_key') || '';
if (localStorage.getItem('music_base_path')) {
    basePathInput.value = localStorage.getItem('music_base_path');
}
apiKeyInput.addEventListener('change', () => localStorage.setItem('gemini_api_key', apiKeyInput.value.trim()));
basePathInput.addEventListener('change', () => localStorage.setItem('music_base_path', basePathInput.value.trim()));

document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
    });
});

function normalizeText(str) {
    return str.toLowerCase()
        .replace(/\.[^/.]+$/, "")
        .replace(/^\d+[\s._-]+/, "")
        .replace(/[\(\[].*?[\)\]]/g, "")
        .replace(/[-–—_]+/g, " ")
        .replace(/[^\p{L}\p{N}\s]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
}

function calculateSimilarity(s1, s2) {
    if (!s1 || !s2) return 0;
    if (s1 === s2) return 1;
    if (s2.includes(s1) || s1.includes(s2)) {
        return 0.75 + 0.25 * (Math.min(s1.length, s2.length) / Math.max(s1.length, s2.length));
    }
    const costs = [];
    for (let i = 0; i <= s1.length; i++) {
        let lastValue = i;
        for (let j = 0; j <= s2.length; j++) {
            if (i === 0) costs[j] = j;
            else if (j > 0) {
                let newValue = costs[j - 1];
                if (s1.charAt(i - 1) !== s2.charAt(j - 1)) {
                    newValue = Math.min(Math.min(newValue, lastValue), costs[j]) + 1;
                }
                costs[j - 1] = lastValue;
                lastValue = newValue;
            }
        }
        if (i > 0) costs[s2.length] = lastValue;
    }
    const maxLen = Math.max(s1.length, s2.length);
    return (maxLen - costs[s2.length]) / maxLen;
}

async function scanDirectory(dirHandle, currentPath = "") {
    for await (const entry of dirHandle.values()) {
        const entryPath = currentPath ? (currentPath + "/" + entry.name) : entry.name;
        if (entry.kind === 'file') {
            const lowerName = entry.name.toLowerCase();
            if (audioExtensions.some(ext => lowerName.endsWith(ext))) {
                musicLibrary.push({
                    rawName: entry.name,
                    cleanName: normalizeText(entry.name),
                    relativePath: entryPath
                });
            }
        } else if (entry.kind === 'directory') {
            await scanDirectory(entry, entryPath);
        }
    }
}

document.getElementById('scanBtn').addEventListener('click', async () => {
    const fallbackInput = document.getElementById('fallbackDirInput');
    try {
        if ('showDirectoryPicker' in window) {
            const dirHandle = await window.showDirectoryPicker();
            document.getElementById('scanStatus').innerText = "Сканирую папки...";
            musicLibrary = [];
            await scanDirectory(dirHandle, dirHandle.name);
            onLibraryLoaded();
        } else {
            fallbackInput.click();
        }
    } catch (err) {
        // Если браузер или Android заблокировал современный метод — открываем запасной
        fallbackInput.click();
    }
});

document.getElementById('fallbackDirInput').addEventListener('change', (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;
    document.getElementById('scanStatus').innerText = "Сканирую файлы...";
    musicLibrary = [];

    for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (audioExtensions.some(ext => lowerName.endsWith(ext))) {
            const relPath = file.webkitRelativePath || file.name;
            musicLibrary.push({
                rawName: file.name,
                cleanName: normalizeText(file.name),
                relativePath: relPath
            });
        }
    }
    onLibraryLoaded();
});

function onLibraryLoaded() {
    document.getElementById('scanStatus').innerText = "✅ В базе треков: " + musicLibrary.length;
    if (musicLibrary.length > 0) {
        document.getElementById('matchBtn').disabled = false;
        document.getElementById('generateAiBtn').disabled = false;
    }
}

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function callGemini(parts) {
    const key = apiKeyInput.value.trim();
    if (!key) throw new Error("Вставь Gemini API Key в первом блоке!");
    const base = atob("aHR0cHM6Ly9nZW5lcmF0aXZlbGFuZ3VhZ2UuZ29vZ2xlYXBpcy5jb20vdjFiZXRhL21vZGVscy8=");
    const modelsToTry = [modelSelect.value, "gemini-3-flash-preview", "gemini-2.5-flash-lite"];
    let lastError = "";

    for (const model of modelsToTry) {
        const url = base + model + ":generateContent?key=" + encodeURIComponent(key);
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts }] })
        });
        const data = await response.json();
        if (response.ok) {
            return data.candidates[0].content.parts[0].text;
        }
        lastError = data.error?.message || "Ошибка API";
        if (!lastError.includes("high demand") && !lastError.includes("overloaded")) {
            throw new Error(lastError);
        }
    }
    throw new Error("Все модели сейчас перегружены: " + lastError);
}

document.getElementById('generateAiBtn').addEventListener('click', async () => {
    const promptText = document.getElementById('aiPrompt').value.trim();
    const status = document.getElementById('aiStatus');
    if (!promptText) return alert("Напиши запрос для ИИ!");

    try {
        status.innerText = "🧠 Анализирую всю коллекцию и собираю все подходящие треки...";
        const shuffled = [...musicLibrary].sort(() => Math.random() - 0.5);
        const allTracksList = shuffled.map(t => t.cleanName).join('\n');

        const fullPrompt = 
            "Ты профессиональный музыкальный куратор с глубоким знанием жанров, сцен и эпох.\n" +
            "Вот полная аудиотека пользователя:\n" + allTracksList + "\n\n" +
            "Запрос пользователя: \"" + promptText + "\".\n\n" +
            "ПРАВИЛА ПОДБОРА:\n" +
            "1. Проанализируй ВЕСЬ список от первой до последней строки.\n" +
            "2. Подбирай треки строго по реальному музыкальному жанру, звучанию и вайбу (например, 'гетто' = западный олдскульный хип-хоп, бум-бэп, гангста-рэп, джи-фанк вроде KRS-One, Chamillionaire, 2Pac, Wu-Tang; 'ню-метал' = Limp Bizkit, Korn, Linkin Park, Deftones, Slipknot и т.д.). Избегай случайных жанров и пародий, если их не просили.\n" +
            "3. НИКАКИХ ОГРАНИЧЕНИЙ НА КОЛИЧЕСТВО: включи в плейлист АБСОЛЮТНО ВСЕ треки из списка выше, которые подходят под запрос (даже если их окажется 100, 500 или 1000). Ограничивай количество только в том случае, если пользователь сам явно указал цифру в запросе.\n" +
            "4. Чередуй исполнителей между собой, чтобы треки одного артиста не шли подряд друг за другом.\n" +
            "5. Выведи ТОЛЬКО названия выбранных треков точно в том виде, как они написаны в списке выше (каждый с новой строки, без нумерации, тире в начале и комментариев).";

        const resultText = await callGemini([{ text: fullPrompt }]);
        document.getElementById('trackInput').value = resultText.trim();
        status.innerText = "✅ Подборка готова! Ищу файлы...";
        document.getElementById('matchBtn').click();
    } catch (err) {
        status.innerText = "❌ " + err.message;
    }
});


document.getElementById('generateAiBtn').addEventListener('click', async () => {
    const promptText = document.getElementById('aiPrompt').value.trim();
    const status = document.getElementById('aiStatus');
    if (!promptText) return alert("Напиши запрос для ИИ!");

    try {
        status.innerText = "🧠 Собираю плейлист из твоей базы...";
        const allTracksList = musicLibrary.map(t => t.cleanName).join('\n');
        const fullPrompt = "Библиотека треков:\n" + allTracksList + "\n\nЗапрос: " + promptText + "\nВыбери подходящие треки из списка выше. Выведи ТОЛЬКО их названия (каждое с новой строки, без нумерации и комментариев).";
        const resultText = await callGemini([{ text: fullPrompt }]);
        document.getElementById('trackInput').value = resultText.trim();
        status.innerText = "✅ Подборка готова! Ищу файлы...";
        document.getElementById('matchBtn').click();
    } catch (err) {
        status.innerText = "❌ " + err.message;
    }
});

function renderResults(items) {
    const resultsDiv = document.getElementById('resultsList');
    resultsDiv.innerHTML = '';
    finalPaths = [];
    const seenPaths = new Set();

    items.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'track-item';
        if (item.found) {
            if (seenPaths.has(item.path)) return;
            seenPaths.add(item.path);
            finalPaths.push(item.path);
            const colorClass = item.confidence >= 75 ? 'match-good' : 'match-warn';
            div.innerHTML = '<div><div style="color:#aaa;font-size:11px;">' + item.query + '</div><div class="' + colorClass + '">✔ ' + item.path + ' (' + item.confidence + '%)</div></div><button class="del-btn" data-idx="' + index + '">✖</button>';
        } else {
            div.innerHTML = '<div><div><b>' + item.query + '</b></div><div class="match-bad">✖ Не найдено (похожее: ' + (item.bestGuess || 'нет') + ')</div></div>';
        }
        resultsDiv.appendChild(div);
    });

    document.querySelectorAll('.del-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            currentSearchResults.splice(Number(btn.dataset.idx), 1);
            renderResults(currentSearchResults);
        });
    });

    document.getElementById('foundCount').innerText = finalPaths.length;
    document.getElementById('resultCard').style.display = 'block';
}

document.getElementById('matchBtn').addEventListener('click', () => {
    const lines = document.getElementById('trackInput').value.split('\n').map(l => l.trim()).filter(l => l);
    if (!lines.length) return;

    currentSearchResults = lines.map(query => {
        const normQuery = normalizeText(query);
        let bestMatch = null;
        let bestScore = 0;
        for (const track of musicLibrary) {
            const score = calculateSimilarity(normQuery, track.cleanName);
            if (score > bestScore) {
                bestScore = score;
                bestMatch = track;
            }
        }
        const confidence = Math.round(bestScore * 100);
        if (bestMatch && confidence >= 55) {
            return { query, found: true, path: bestMatch.relativePath, confidence };
        }
        return { query, found: false, bestGuess: bestMatch ? (bestMatch.rawName + " (" + confidence + "%)") : null };
    });
    renderResults(currentSearchResults);
});

document.getElementById('downloadBtn').addEventListener('click', () => {
    let basePath = basePathInput.value.trim();
    const bs = String.fromCharCode(92);
    const isWindows = basePath.indexOf(bs) !== -1;
    const sep = isWindows ? bs : '/';
 while (basePath.endsWith('/') || basePath.endsWith(bs)) {
        basePath = basePath.slice(0, -1);
    }
    const playlistName = document.getElementById('playlistName').value.trim() || "playlist";
    let m3uContent = "#EXTM3U\n";
    finalPaths.forEach(relPath => {
        const formattedRel = isWindows ? relPath.split('/').join(bs) : relPath;
        m3uContent += basePath + sep + formattedRel + "\n";
    });
    const blob = new Blob([m3uContent], { type: 'audio/x-mpegurl;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = playlistName + ".m3u";
    a.click();
    URL.revokeObjectURL(url);
});
