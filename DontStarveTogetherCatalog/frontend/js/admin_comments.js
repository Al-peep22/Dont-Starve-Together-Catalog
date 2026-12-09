const pendingList = document.querySelector("[data-pending-list]");
let pendingComments = [];

function renderPending() {
    pendingList.replaceChildren();
    adminStatus.textContent = pendingComments.length ? "" : "No comments are waiting for review.";
    for (const comment of pendingComments) {
        const card = document.createElement("li");
        card.className = "admin-card";

        const on = document.createElement("p");
        on.append("On: ", entryLink(comment));
        const by = document.createElement("p");
        by.append("By: ", userLabel(comment.username, comment.flags, comment.restricted));
        const text = document.createElement("blockquote");
        text.textContent = comment.text;
        card.append(on, by, text);

        const thread = document.createElement("div");
        thread.hidden = true;
        const actions = document.createElement("div");
        actions.className = "admin-actions";

        if (comment.isReply) {
            actions.append(makeButton("View more", async button => {
                if (thread.hidden && !thread.childElementCount) {
                    const ancestors = await adminRequest(`/api/admin/comments/${comment.id}/thread`);
                    const heading = document.createElement("p");
                    heading.textContent = "Replying to:";
                    thread.append(heading);
                    for (const ancestor of ancestors) {
                        const quote = document.createElement("blockquote");
                        quote.textContent = `${ancestor.username}: ${ancestor.text} [${ancestor.status}]`;
                        thread.append(quote);
                    }
                }
                thread.hidden = !thread.hidden;
                button.textContent = thread.hidden ? "View more" : "View less";
            }));
        }

        if (!comment.isCurrentUser) {
            actions.append(
                makeButton("Approve", () => review(comment, "approve")),
                makeButton("Decline", () => review(comment, "decline"))
            );
        } else {
            const notice = document.createElement("p");
            notice.textContent = "Another admin must review your comment.";
            actions.append(notice);
        }
        if (!comment.isAdmin) {
            actions.append(makeButton(comment.restricted ? "Remove restriction" : "Restrict user", async () => {
                const restricted = !comment.restricted;
                await adminRequest(`/api/admin/users/${comment.userId}/restriction`, "PUT", { restricted });
                for (const other of pendingComments) {
                    if (other.userId === comment.userId) {
                        other.restricted = restricted;
                    }
                }
                renderPending();
            }));
        }
        card.append(actions, thread);
        pendingList.append(card);
    }
}

async function review(comment, action) {
    await adminRequest(`/api/admin/comments/${comment.id}/${action}`, "POST", {});
    pendingComments = pendingComments.filter(other => other.id !== comment.id);
    if (action === "decline") {
        for (const other of pendingComments) {
            if (other.userId === comment.userId) {
                other.flags += 1;
            }
        }
    }
    renderPending();
}

(async () => {
    try {
        pendingComments = await adminRequest("/api/admin/comments/pending");
        renderPending();
    } catch (error) {
        console.error("Failed to load pending comments:", error);
        adminStatus.textContent = error.message;
    }
})();
