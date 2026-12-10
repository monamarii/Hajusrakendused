const API_BASE_URL = 'https://demo2.z-bit.ee';
const TOKEN_KEY = 'todoApiToken';

let taskList;
let taskApp;
let loginPanel;
let loginForm;
let registerPanel;
let registerForm;
let addTaskButton;
let signOutButton;
let apiMessage;
let mutationQueue = Promise.resolve();

window.addEventListener('load', async () => {
    taskList = document.querySelector('#task-list');
    taskApp = document.querySelector('#task-app');
    loginPanel = document.querySelector('#login-panel');
    loginForm = document.querySelector('#login-form');
    registerPanel = document.querySelector('#register-panel');
    registerForm = document.querySelector('#register-form');
    addTaskButton = document.querySelector('#add-task');
    signOutButton = document.querySelector('#sign-out');
    apiMessage = document.querySelector('#api-message');

    loginForm.addEventListener('submit', signIn);
    registerForm.addEventListener('submit', registerUser);
    document.querySelector('#show-register').addEventListener('click', showRegistrationPanel);
    document.querySelector('#show-login').addEventListener('click', showSignInPanel);
    addTaskButton.addEventListener('click', addTask);
    signOutButton.addEventListener('click', signOut);

    if (!sessionStorage.getItem(TOKEN_KEY)) {
        return;
    }

    try {
        await loadTasks();
    } catch (error) {
        handleApiError(error);
    }
});

async function apiRequest(path, { method = 'GET', body, authenticated = true } = {}) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
    }

    if (authenticated) {
        const token = sessionStorage.getItem(TOKEN_KEY);
        if (!token) {
            throw new Error('Sign in before managing tasks.');
        }
        headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
    });

    const responseText = await response.text();
    let responseData = null;
    if (responseText) {
        try {
            responseData = JSON.parse(responseText);
        } catch {
            if (response.ok) {
                throw new Error('The task server returned an invalid response.');
            }
            responseData = { message: responseText };
        }
    }

    if (!response.ok) {
        const error = new Error(
            responseData?.message || responseData?.error || `Request failed (${response.status}).`
        );
        error.status = response.status;
        throw error;
    }

    return responseData;
}

async function signIn(event) {
    event.preventDefault();
    const submitButton = loginForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    showMessage('');

    try {
        const response = await apiRequest('/users/get-token', {
            method: 'POST',
            authenticated: false,
            body: {
                username: loginForm.elements.username.value.trim(),
                password: loginForm.elements.password.value
            }
        });

        if (typeof response?.access_token !== 'string' || !response.access_token) {
            throw new Error('The server did not return an access token.');
        }

        sessionStorage.setItem(TOKEN_KEY, response.access_token);
        await loadTasks();
        loginForm.reset();
    } catch (error) {
        handleApiError(error);
    } finally {
        submitButton.disabled = false;
    }
}

async function registerUser(event) {
    event.preventDefault();
    const submitButton = registerForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    showMessage('');

    const username = registerForm.elements.username.value.trim();
    const password = registerForm.elements.newPassword.value;

    try {
        const response = await apiRequest('/users', {
            method: 'POST',
            authenticated: false,
            body: {
                username,
                firstname: registerForm.elements.firstname.value.trim(),
                lastname: registerForm.elements.lastname.value.trim(),
                newPassword: password
            }
        });

        let token = response?.access_token;
        if (typeof token !== 'string' || !token) {
            const loginResponse = await apiRequest('/users/get-token', {
                method: 'POST',
                authenticated: false,
                body: { username, password }
            });
            token = loginResponse?.access_token;
        }

        if (typeof token !== 'string' || !token) {
            throw new Error('The server did not return an access token.');
        }

        sessionStorage.setItem(TOKEN_KEY, token);
        await loadTasks();
        registerForm.reset();
    } catch (error) {
        handleApiError(error);
    } finally {
        submitButton.disabled = false;
    }
}

async function loadTasks() {
    const response = await apiRequest('/tasks');
    if (!Array.isArray(response)) {
        throw new Error('The task server returned an invalid task list.');
    }

    const tasks = response.map(mapApiTask);
    taskList.replaceChildren();
    tasks.forEach(renderTask);
    loginPanel.hidden = true;
    registerPanel.hidden = true;
    taskApp.hidden = false;
    showMessage('');
}

function mapApiTask(task) {
    if (
        !task ||
        (typeof task.id !== 'number' && typeof task.id !== 'string') ||
        typeof task.title !== 'string'
    ) {
        throw new Error('The task server returned an invalid task.');
    }

    return {
        id: task.id,
        name: task.title,
        completed: task.marked_as_done === true
    };
}

async function addTask() {
    addTaskButton.disabled = true;
    try {
        const title = `Task ${taskList.children.length + 1}`;
        const response = await queueMutation(() => apiRequest('/tasks', {
            method: 'POST',
            body: { title, desc: '' }
        }));
        renderTask(mapApiTask(response));
        showMessage('');
    } catch (error) {
        handleApiError(error);
    } finally {
        addTaskButton.disabled = false;
    }
}

function queueMutation(operation) {
    const request = mutationQueue.catch(() => undefined).then(operation);
    mutationQueue = request;
    return request;
}

function renderTask(task) {
    const taskRow = document.querySelector('[data-template="task-row"]').cloneNode(true);
    taskRow.removeAttribute('data-template');

    const taskUrl = `/tasks/${encodeURIComponent(task.id)}`;
    const name = taskRow.querySelector("[name='name']");
    name.value = task.name;
    let saveNameTimeout;
    async function saveTaskName() {
        const title = name.value;
        if (title === task.name) {
            return;
        }

        try {
            await queueMutation(() => apiRequest(taskUrl, {
                method: 'PUT',
                body: { title }
            }));
            task.name = title;
            showMessage('');
        } catch (error) {
            handleApiError(error);
        }
    }

    name.addEventListener('input', () => {
        resizeTaskName(name);
        clearTimeout(saveNameTimeout);
        saveNameTimeout = setTimeout(saveTaskName, 400);
    });
    name.addEventListener('change', () => {
        clearTimeout(saveNameTimeout);
        void saveTaskName();
    });
    resizeTaskName(name);

    const checkbox = taskRow.querySelector('.ant-checkbox');
    const completed = taskRow.querySelector("[name='completed']");
    completed.checked = task.completed;

    const deleteButton = taskRow.querySelector('.delete-task');
    deleteButton.addEventListener('click', async () => {
        deleteButton.disabled = true;
        try {
            await queueMutation(() => apiRequest(taskUrl, { method: 'DELETE' }));
            taskRow.remove();
            showMessage('');
        } catch (error) {
            deleteButton.disabled = false;
            handleApiError(error);
        }
    });

    hydrateAntCheckboxes(taskRow);
    completed.addEventListener('change', async () => {
        const markedAsDone = completed.checked;
        try {
            await queueMutation(() => apiRequest(taskUrl, {
                method: 'PUT',
                body: { marked_as_done: markedAsDone }
            }));
            task.completed = markedAsDone;
            showMessage('');
        } catch (error) {
            completed.checked = task.completed;
            checkbox.classList.toggle('ant-checkbox-checked', task.completed);
            handleApiError(error);
        }
    });

    taskList.appendChild(taskRow);
}

function signOut() {
    sessionStorage.removeItem(TOKEN_KEY);
    taskList.replaceChildren();
    taskApp.hidden = true;
    showSignInPanel();
    loginForm.reset();
    registerForm.reset();
    showMessage('');
}

function handleApiError(error) {
    if (error.status === 401) {
        sessionStorage.removeItem(TOKEN_KEY);
        showSignInPanel();
    }
    showMessage(error.message || 'The request could not be completed.');
}

function showRegistrationPanel() {
    loginPanel.hidden = true;
    registerPanel.hidden = false;
    showMessage('');
}

function showSignInPanel() {
    loginPanel.hidden = false;
    registerPanel.hidden = true;
    taskApp.hidden = true;
    showMessage('');
}

function showMessage(message) {
    apiMessage.textContent = message;
    apiMessage.hidden = !message;
}

function resizeTaskName(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
}

function createAntCheckbox() {
    const checkbox = document.querySelector('[data-template="ant-checkbox"]').cloneNode(true);
    checkbox.removeAttribute('data-template');
    hydrateAntCheckboxes(checkbox);
    return checkbox;
}

/**
 * See funktsioon aitab lisada eridisainiga checkboxile vajalikud event listenerid
 * @param {HTMLElement} element Checkboxi wrapper element või konteiner element mis sisaldab mitut checkboxi
 */
function hydrateAntCheckboxes(element) {
    const elements = element.querySelectorAll('.ant-checkbox-wrapper');
    for (let i = 0; i < elements.length; i++) {
        const wrapper = elements[i];

        if (wrapper.__hydrated) {
            continue;
        }
        wrapper.__hydrated = true;

        const checkbox = wrapper.querySelector('.ant-checkbox');
        const input = wrapper.querySelector('.ant-checkbox-input');
        if (input.checked) {
            checkbox.classList.add('ant-checkbox-checked');
        }

        input.addEventListener('change', () => {
            checkbox.classList.toggle('ant-checkbox-checked', input.checked);
        });
    }
}
