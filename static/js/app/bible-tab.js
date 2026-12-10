import { getAuthHeader, withBasePath } from '../images/client.js';

function normalizaTextoVersiculo(verso) {
    const numero = verso.numero.toString();
    const versiculo = verso.texto;
    const LIMIT = 200;
    if (versiculo.length <= LIMIT) {
        return [verso];
    }

    const versos = [];
    if (versiculo.indexOf(';') > 0) {
        const dividido = versiculo.split(';');
        const meio = Math.floor(dividido.length / 2);
        const joined = dividido.slice(0, meio).join(';');
        const resto = dividido.slice(meio).join(';');
        if (resto.search(/[A-Za-z]/) === -1) {
            return [verso];
        }
        if (joined.length < LIMIT && resto.length < LIMIT) {
            versos.push({ numero: numero.concat('a'), texto: joined + ';' });
            versos.push({ numero: numero.concat('b'), texto: resto });
            return versos;
        }
    }

    const excessos = Math.floor(versiculo.length / LIMIT);
    let sobraTexto = '';
    for (let i = 0; i < excessos; i++) {
        const parte = versiculo.slice(i * LIMIT, (i + 1) * LIMIT);
        const lastSpace = parte.lastIndexOf(' ');
        const splitIdx = lastSpace > 0 ? lastSpace : parte.length;
        versos.push({
            numero: numero.concat(String.fromCharCode(97 + i)),
            texto: sobraTexto + parte.slice(0, splitIdx)
        });
        sobraTexto = parte.slice(splitIdx);
    }

    const ultimoTexto = versiculo.slice(excessos * LIMIT - sobraTexto.length);
    if (ultimoTexto.split(' ').filter(Boolean).length <= 1 && versos.length > 0) {
        const last = versos.pop();
        const letraParte = String.fromCharCode(97 + excessos - 1);
        versos.push({
            numero: numero.concat(letraParte),
            texto: last.texto + ultimoTexto
        });
        return versos;
    }

    versos.push({
        numero: numero.concat(String.fromCharCode(97 + excessos)),
        texto: ultimoTexto
    });
    return versos;
}

export function initBibleTab({ showToast, onContentChanged, onClearAll }) {
    const livroSelect = document.getElementById('livro');
    const livroBusca = document.getElementById('livro-busca');
    const livrosBiblia = document.getElementById('livros-biblia');
    const capituloSelect = document.getElementById('capitulo');
    const livroCapituloHeader = document.getElementById('livro-capitulo');
    const versesList = document.getElementById('bible-verses-list');
    const btnAnterior = document.getElementById('anterior-versiculo');
    const btnProximo = document.getElementById('proximo-versiculo');
    const btnLimpar = document.getElementById('bible-limpar-tela');

    function removeBlockSelectedClass() {
        versesList.querySelectorAll('.bloco-selected, .hilited, .bloco-waiting').forEach(el => {
            el.classList.remove('bloco-selected', 'hilited', 'bloco-waiting');
        });
    }

    async function fetchLivros() {
        const resp = await fetch(withBasePath('/api/bible/books'));
        if (!resp.ok) throw new Error('Erro ao buscar livros da Bíblia');
        const livros = await resp.json();
        return livros.map(livro => ({
            id: livro.abbrev.pt,
            nome: livro.name,
            capitulos: livro.chapters
        }));
    }

    async function fetchCapitulo(livro, numCapitulo) {
        const resp = await fetch(withBasePath(`/api/bible/chapter/acf/${livro}/${numCapitulo}`));
        if (!resp.ok) {
            const body = await resp.json().catch(() => ({}));
            throw new Error(body.error || 'Erro ao buscar capítulo da Bíblia');
        }
        const capitulo = await resp.json();
        return capitulo.verses.map(verso => ({
            numero: verso.number,
            texto: verso.text
        }));
    }

    async function emitBibleVerse(chapterRef, content) {
        return fetch(withBasePath('/api/content/set/main'), {
            method: 'POST',
            headers: {
                Authorization: getAuthHeader(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                content,
                type: 'TEXT',
                contentId: 'bible ' + chapterRef
            })
        });
    }

    async function sendVerseToLive(cardEl, verso, livro, capitulo) {
        const capituloCompleto = `${livro} ${capitulo}`;
        cardEl.classList.add('bloco-waiting');

        const prevId = cardEl.previousElementSibling ? cardEl.previousElementSibling.id : '';
        const nextId = cardEl.nextElementSibling ? cardEl.nextElementSibling.id : '';
        btnAnterior.disabled = !prevId;
        btnProximo.disabled = !nextId;
        btnAnterior.dataset.versiculo = prevId;
        btnProximo.dataset.versiculo = nextId;

        const [abbrev, capituloStored] = (window.sessionStorage.getItem('bibleChapter') || 'gn 1').split(' ');
        window.sessionStorage.setItem('bibleChapter', `${abbrev} ${capituloStored} ${verso.numero}`);

        try {
            await emitBibleVerse(`${capituloCompleto}:${verso.numero}`, verso.texto);
            removeBlockSelectedClass();
            cardEl.classList.add('bloco-selected');
            cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            onContentChanged?.();
        } catch (err) {
            cardEl.classList.remove('bloco-waiting');
            showToast('Erro ao exibir versículo: ' + err.message);
        }
    }

    async function preencheVersiculos() {
        const selectedOption = livroSelect.options[livroSelect.selectedIndex];
        if (!selectedOption) return;

        const livro = selectedOption.textContent;
        const abbrev = selectedOption.value;
        const capitulo = capituloSelect.value;
        const header = `${livro} ${capitulo}`;
        livroCapituloHeader.textContent = header;

        versesList.innerHTML = '';
        const savedVerse = (window.sessionStorage.getItem('bibleChapter') || '').split(' ')[2] || '';
        window.sessionStorage.setItem('bibleChapter', `${abbrev} ${capitulo}`);

        btnAnterior.disabled = true;
        btnProximo.disabled = true;
        btnAnterior.dataset.versiculo = '';
        btnProximo.dataset.versiculo = '';

        try {
            const versos = await fetchCapitulo(abbrev, capitulo);
            const versosNormalizados = versos.flatMap(normalizaTextoVersiculo);

            versosNormalizados.forEach(verso => {
                const card = document.createElement('div');
                card.id = `bloco-${abbrev}-${capitulo}-${verso.numero}`;
                card.className = 'bible-verse-card';

                const numSpan = document.createElement('span');
                numSpan.className = 'bible-verse-num';
                numSpan.textContent = verso.numero;

                const textP = document.createElement('p');
                textP.className = 'bible-verse-text';
                textP.textContent = verso.texto;

                card.append(numSpan, textP);
                card.addEventListener('click', () => sendVerseToLive(card, verso, livro, capitulo));
                versesList.appendChild(card);
            });

            if (savedVerse) {
                const savedCard = document.getElementById(`bloco-${abbrev}-${capitulo}-${savedVerse}`);
                if (savedCard) savedCard.classList.add('hilited');
            }
        } catch (err) {
            showToast(`${header} - ${err.message}`);
        }
    }

    function preencheCapitulos(capituloSelecionado = 1) {
        const selectedOption = livroSelect.options[livroSelect.selectedIndex];
        if (!selectedOption) return;
        const total = parseInt(selectedOption.dataset.capitulos, 10) || 1;
        capituloSelect.innerHTML = '';
        for (let i = 1; i <= total; i++) {
            const opt = document.createElement('option');
            opt.value = i;
            opt.textContent = i;
            capituloSelect.appendChild(opt);
        }
        capituloSelect.value = capituloSelecionado;
        preencheVersiculos();
    }

    livroSelect.addEventListener('change', () => {
        window.sessionStorage.removeItem('bibleChapter');
        preencheCapitulos(1);
    });

    livroBusca.addEventListener('change', () => {
        const nomeBuscado = livroBusca.value.trim().toLocaleLowerCase('pt-BR');
        const found = Array.from(livroSelect.options).find(
            opt => opt.textContent.toLocaleLowerCase('pt-BR') === nomeBuscado
        );
        if (!found) {
            if (livroSelect.selectedIndex >= 0) {
                livroBusca.value = livroSelect.options[livroSelect.selectedIndex].textContent;
            }
            return;
        }
        if (livroSelect.value !== found.value) {
            livroSelect.value = found.value;
            livroSelect.dispatchEvent(new Event('change'));
        }
    });

    capituloSelect.addEventListener('change', () => {
        window.sessionStorage.removeItem('bibleChapter');
        preencheVersiculos();
    });

    [btnAnterior, btnProximo].forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.versiculo;
            if (targetId) {
                const card = document.getElementById(targetId);
                card?.click();
            }
        });
    });

    btnLimpar.addEventListener('click', () => {
        onClearAll?.();
    });

    fetchLivros()
        .then(livros => {
            livros.forEach(livro => {
                const opt = document.createElement('option');
                opt.value = livro.id;
                opt.textContent = livro.nome;
                opt.dataset.capitulos = livro.capitulos;
                livroSelect.appendChild(opt);

                const suggestion = document.createElement('option');
                suggestion.value = livro.nome;
                livrosBiblia.appendChild(suggestion);
            });

            const [abbrev, capitulo] = (window.sessionStorage.getItem('bibleChapter') || 'gn 1').split(' ');
            livroSelect.value = abbrev || 'gn';
            if (livroSelect.selectedIndex >= 0) {
                livroBusca.value = livroSelect.options[livroSelect.selectedIndex].textContent;
            }
            preencheCapitulos(capitulo || 1);
        })
        .catch(err => showToast(err.message));

    return {
        clearSelection: () => {
            removeBlockSelectedClass();
            window.sessionStorage.removeItem('bibleChapter');
        }
    };
}
