(async function setupComments() {
    const page = document.querySelector("[data-catalog-page=detail]");
    const entryId = new URLSearchParams(window.location.search).get("id");
    if (!page || !entryId) {
        return;
    }
    const category = page.dataset.category;

    const section = document.createElement("section");
    section.className = "comments";
    const heading = document.createElement("h2");
    heading.textContent = "Comments";
    const list = document.createElement("ul");
    list.className = "comment-list";
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    const formMount = document.createElement("div");
    section.append(heading, list, status, formMount);
    page.append(section);

    let replyTo = null;

    function renderComments(comments) {
        list.replaceChildren();
        const byId = new Map(comments.map(comment => [comment.id, comment]));
        for (const comment of comments) {
            const item = document.createElement("li");
            item.className = "comment";
            const author = document.createElement("strong");
            author.textContent = comment.username;
            item.append(author);
            const parent = comment.parentId && byId.get(comment.parentId);
            if (parent) {
                const note = document.createElement("span");
                note.className = "comment-reply-note";
                note.textContent = ` replying to ${parent.username}`;
                item.append(note);
            }
            const text = document.createElement("p");
            text.textContent = comment.text;
            const reply = document.createElement("button");
            reply.type = "button";
            reply.className = "comment-action";
            reply.textContent = "Reply";
            reply.addEventListener("click", () => {
                replyTo = comment;
                updateReplyNote();
                formMount.querySelector("textarea")?.focus();
            });
            item.append(text, reply);
            list.append(item);
        }
        if (!comments.length) {
            status.textContent = "No comments yet.";
        }
    }

    async function loadComments() {
        try {
            const response = await fetch(`/api/comments?category=${encodeURIComponent(category)}&id=${encodeURIComponent(entryId)}`);
            if (!response.ok) {
                throw new Error("Unable to load comments.");
            }
            status.textContent = "";
            renderComments(await response.json());
        } catch (error) {
            console.error("Failed to load comments:", error);
            status.textContent = error.message;
        }
    }

    let replyNote;
    function updateReplyNote() {
        if (!replyNote) {
            return;
        }
        replyNote.replaceChildren();
        if (replyTo) {
            replyNote.append(`Replying to ${replyTo.username} `);
            const cancel = document.createElement("button");
            cancel.type = "button";
            cancel.className = "comment-action";
            cancel.textContent = "Cancel";
            cancel.addEventListener("click", () => {
                replyTo = null;
                updateReplyNote();
            });
            replyNote.append(cancel);
        }
    }

    async function setupForm() {
        let user = null;
        try {
            const response = await fetch("/api/auth/me");
            if (response.ok) {
                user = (await response.json()).user;
            }
        } catch (error) {
            console.error("Failed to check account:", error);
        }
        if (!user) {
            const link = document.createElement("a");
            link.href = "/pages/profile.html";
            link.textContent = "Sign in";
            formMount.append(link, " to leave a comment.");
            return;
        }
        if (user.restricted) {
            formMount.textContent = "Your account is under review, so you cannot add comments right now.";
            return;
        }

        const form = document.createElement("form");
        replyNote = document.createElement("p");
        const label = document.createElement("label");
        label.textContent = "Add a comment ";
        const textarea = document.createElement("textarea");
        textarea.maxLength = 1000;
        textarea.rows = 3;
        textarea.required = true;
        label.append(textarea);
        const submit = document.createElement("button");
        submit.type = "submit";
        submit.textContent = "Post comment";
        form.append(replyNote, label, submit);
        formMount.append(form);

        form.addEventListener("submit", async event => {
            event.preventDefault();
            submit.disabled = true;
            try {
                const response = await fetch("/api/comments", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
                    body: JSON.stringify({
                        category,
                        id: entryId,
                        name: page.querySelector("[data-record-title]")?.textContent || "Untitled",
                        text: textarea.value,
                        parentId: replyTo ? replyTo.id : null
                    })
                });
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.error || "Unable to post your comment.");
                }
                textarea.value = "";
                replyTo = null;
                updateReplyNote();
                await loadComments();
                status.textContent = result.status === "pending"
                    ? "Your comment was submitted and is waiting for admin approval."
                    : "";
            } catch (error) {
                console.error("Failed to post comment:", error);
                status.textContent = error.message;
            } finally {
                submit.disabled = false;
            }
        });
    }

    await Promise.all([loadComments(), setupForm()]);
})();
