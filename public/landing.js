const form = document.querySelector("#request-form");
const status = document.querySelector("#form-status");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button");
  const payload = Object.fromEntries(new FormData(form));
  for (const element of form.querySelectorAll(".field-error")) element.textContent = "";
  status.className = "form-note";
  status.textContent = "Saving your request…";
  button.disabled = true;
  try {
    const response = await fetch("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) {
      for (const [field, message] of Object.entries(result.errors || {})) {
        const target = document.querySelector(`#${field}-error`);
        if (target) target.textContent = message;
      }
      throw new Error(result.error || "Please check the highlighted fields.");
    }
    form.reset();
    status.className = "form-note success";
    status.textContent = "Thanks — your request is saved. We’ll call within one business day.";
  } catch (error) {
    status.className = "form-note error";
    status.textContent = error.message || "We couldn’t save your request. Your details are still here—please try again.";
  } finally {
    button.disabled = false;
  }
});
