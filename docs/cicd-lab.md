# CI/CD Lab: Jenkins and GitHub Actions

Both pipelines build and deploy the Node app and Helm chart from the Kubernetes lab (`k8s-lab`). Commands are for Windows PowerShell, run from inside `k8s-lab-7`.

**All files are already in this folder.** The code listings below are for reference and the app and chart changes are applied, so begin with the push commands in section 2.

| Stage | Jenkins | GitHub Actions |
|---|---|---|
| Trigger | Poll Git every ~2 min | Push or pull request to `main` |
| Test and lint | Docker test stage, `helm lint` | Same |
| Build and smoke test | Docker | Docker |
| Registry | Docker Hub | GitHub Container Registry (GHCR) |
| Deploy | Helm to your minikube | Helm to a temporary kind cluster on the runner |
| Verify | Call the Service, check build number | Call the Service, check run number |

You need Docker Desktop, minikube, kubectl, Helm, Git, a GitHub account and a Docker Hub account.

```text
k8s-lab-7/
  .github/workflows/cicd.yml    new
  jenkins/Dockerfile            new
  Jenkinsfile                   new
  .gitignore                    new
  app/server.js, task.js        unchanged
  app/test.js                   new
  app/Dockerfile                changed
  mychart/                      one change in templates/deployment.yaml
```

## 1. App changes

**`app/test.js`**

```javascript
const test = require('node:test');
const assert = require('node:assert');
const { spawn, execFileSync } = require('child_process');

test('server returns the configured values', async (t) => {
  const server = spawn(process.execPath, ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: '3100', APP_MESSAGE: 'test-message', APP_ENV: 'ci' }
  });
  t.after(() => server.kill());

  // Wait for the "Listening on" log line
  await new Promise((resolve, reject) => {
    server.stdout.once('data', resolve);
    server.once('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });

  const res = await fetch('http://127.0.0.1:3100');
  const body = await res.json();
  assert.strictEqual(res.status, 200);
  assert.strictEqual(body.message, 'test-message');
  assert.strictEqual(body.env, 'ci');
});

test('task runs to completion', () => {
  const out = execFileSync(process.execPath, ['task.js', 'ci-task'], { cwd: __dirname });
  assert.match(out.toString(), /ci-task completed/);
});
```

**`app/Dockerfile`**

```dockerfile
FROM node:22-alpine AS base
WORKDIR /app
COPY server.js task.js ./

# Used only by the Test stage: the build fails if a test fails
FROM base AS test
COPY test.js ./
RUN node --test test.js

# Final image (default target)
FROM base AS runtime
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

In `mychart/templates/deployment.yaml`, add this inside the `web` container, just above `envFrom:` (same indentation). It stops traffic reaching a pod before the app is listening.

```yaml
          readinessProbe:
            httpGet:
              path: /
              port: 3000
            periodSeconds: 3
```

**`.gitignore`**

```text
jenkins-kubeconfig
patch.yaml
```

## 2. GitHub Actions pipeline

**`.github/workflows/cicd.yml`**

```yaml
name: CI/CD

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: azure/setup-helm@v5
        with:
          version: v4.3.2
      - name: Unit tests
        run: docker build --target test ./app
      - name: Lint chart
        run: helm lint ./mychart

  build:
    needs: test
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
    outputs:
      image: ${{ steps.meta.outputs.image }}
    steps:
      - uses: actions/checkout@v7
      - name: Set image name (GHCR needs lowercase)
        id: meta
        run: echo "image=ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/k8s-lab" >> "$GITHUB_OUTPUT"
      - name: Build image
        env:
          IMAGE: ${{ steps.meta.outputs.image }}
        run: docker build --provenance=false -t "$IMAGE:$GITHUB_SHA" ./app
      - name: Smoke test
        env:
          IMAGE: ${{ steps.meta.outputs.image }}
        run: |
          docker run -d --name smoke "$IMAGE:$GITHUB_SHA"
          sleep 3
          docker exec smoke wget -qO- http://127.0.0.1:3000
      - name: Push image to GHCR
        env:
          IMAGE: ${{ steps.meta.outputs.image }}
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          echo "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
          docker push "$IMAGE:$GITHUB_SHA"

  deploy:
    needs: build
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: read
    env:
      IMAGE: ${{ needs.build.outputs.image }}
    steps:
      - uses: actions/checkout@v7
      - uses: azure/setup-helm@v5
        with:
          version: v4.3.2
      - name: Create a Kubernetes cluster (kind)
        uses: helm/kind-action@v1.15.2
        with:
          cluster_name: ci
      - name: Pull image and load it into the cluster
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: |
          echo "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
          docker pull "$IMAGE:$GITHUB_SHA"
          kind load docker-image "$IMAGE:$GITHUB_SHA" --name ci
      - name: Deploy with Helm
        env:
          API_KEY: ${{ secrets.API_KEY || 'demo-key-ci' }}
        run: |
          helm upgrade --install cicd ./mychart \
            --namespace cicd --create-namespace \
            --set-string image.repository="$IMAGE" \
            --set-string image.tag="$GITHUB_SHA" \
            --set-string config.appMessage="GitHub Actions run $GITHUB_RUN_NUMBER" \
            --set-string secret.apiKey="$API_KEY" \
            --wait --rollback-on-failure --timeout 3m
      - name: Verify deployment
        run: |
          kubectl -n cicd rollout status deploy/cicd-web --timeout=60s
          kubectl -n cicd get deploy,svc,cm,secret,job,cronjob,pods
          kubectl -n cicd exec deploy/cicd-web -- wget -qO- http://cicd-web | grep "GitHub Actions run $GITHUB_RUN_NUMBER"
          kubectl -n cicd logs job/cicd-init-job
      - name: Show diagnostics on failure
        if: failure()
        run: |
          kubectl -n cicd get pods
          kubectl -n cicd describe pods
          kubectl -n cicd get events --sort-by=.lastTimestamp
```

**`Jenkinsfile`** (used in section 3; add it now so it is in the first commit)

```groovy
pipeline {
    agent any

    triggers {
        pollSCM('H/2 * * * *')          // check Git for new commits about every 2 minutes
    }

    options {
        disableConcurrentBuilds()
        timeout(time: 15, unit: 'MINUTES')
    }

    environment {
        DOCKERHUB = credentials('dockerhub')   // gives DOCKERHUB_USR and DOCKERHUB_PSW
        RELEASE   = 'cicd'
        NAMESPACE = 'cicd'
    }

    stages {
        stage('Test') {
            steps {
                sh 'docker build --no-cache --target test -t k8s-lab:test ./app'
            }
        }

        stage('Lint chart') {
            steps {
                sh 'helm lint ./mychart'
            }
        }

        stage('Build image') {
            steps {
                sh 'docker build -t "$DOCKERHUB_USR/k8s-lab:$BUILD_NUMBER" ./app'
            }
        }

        stage('Smoke test') {
            steps {
                sh '''
                    docker rm -f smoke || true
                    docker run -d --name smoke "$DOCKERHUB_USR/k8s-lab:$BUILD_NUMBER"
                    sleep 3
                    docker exec smoke wget -qO- http://127.0.0.1:3000
                '''
            }
        }

        stage('Push image') {
            steps {
                sh '''
                    echo "$DOCKERHUB_PSW" | docker login -u "$DOCKERHUB_USR" --password-stdin
                    docker push "$DOCKERHUB_USR/k8s-lab:$BUILD_NUMBER"
                '''
            }
        }

        stage('Deploy') {
            steps {
                withCredentials([
                    file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG'),
                    string(credentialsId: 'api-key', variable: 'API_KEY')
                ]) {
                    sh '''
                        helm upgrade --install "$RELEASE" ./mychart \
                          --namespace "$NAMESPACE" --create-namespace \
                          --set-string image.repository="$DOCKERHUB_USR/k8s-lab" \
                          --set-string image.tag="$BUILD_NUMBER" \
                          --set-string config.appMessage="Jenkins build $BUILD_NUMBER" \
                          --set-string secret.apiKey="$API_KEY" \
                          --wait --rollback-on-failure --timeout 3m
                    '''
                }
            }
        }

        stage('Verify') {
            steps {
                withCredentials([file(credentialsId: 'kubeconfig', variable: 'KUBECONFIG')]) {
                    sh '''
                        kubectl -n "$NAMESPACE" rollout status "deploy/$RELEASE-web" --timeout=60s
                        kubectl -n "$NAMESPACE" exec "deploy/$RELEASE-web" -- wget -qO- "http://$RELEASE-web" | grep "Jenkins build $BUILD_NUMBER"
                    '''
                }
            }
        }
    }

    post {
        always {
            sh 'docker rm -f smoke || true'
            sh 'docker logout || true'
        }
        success {
            echo "Build ${env.BUILD_NUMBER} deployed successfully"
        }
        failure {
            echo 'Pipeline failed: open the red stage to see its log'
        }
    }
}
```

Create an empty repository named `k8s-lab-7` on GitHub (public is simplest), then push:

```bash
git init -b main
git add .
git commit -m "Add CI/CD pipelines"
git remote add origin https://github.com/VarunSinghBot/k8s-lab-7.git
git push -u origin main
```

Open the repository's **Actions** tab. The jobs run in order: `test` → `build` → `deploy`. The image appears under **Packages**.

Optional: add a repository secret `API_KEY` under Settings → Secrets and variables → Actions. Without it, a dummy value is used.

The kind cluster is deleted when the run ends. This shows automated deployment without exposing your laptop; the Jenkins pipeline is the one that deploys to your own cluster.

## 3. Jenkins pipeline

### 3.1 Start Jenkins

**`jenkins/Dockerfile`**

```dockerfile
FROM jenkins/jenkins:lts-jdk21
# Root so Jenkins can use the Docker socket (lab setup only)
USER root

# Docker CLI and Buildx (they talk to the host's Docker through the mounted socket)
COPY --from=docker:cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx

# kubectl
RUN curl -fsSL "https://dl.k8s.io/release/$(curl -fsSL https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl" -o /usr/local/bin/kubectl \
 && chmod +x /usr/local/bin/kubectl

# Helm 4
RUN curl -fsSL https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-4 | bash
```

Start minikube **first**, so it keeps its usual IP address on the Docker network.

```bash
minikube start --driver=docker
docker build -t jenkins-cicd ./jenkins
docker run -d --name jenkins --network minikube -p 8080:8080 -v jenkins_home:/var/jenkins_home -v /var/run/docker.sock:/var/run/docker.sock jenkins-cicd
docker exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword
```

Open http://localhost:8080, paste the password, choose **Install suggested plugins** and create an admin user.

This setup gives Jenkins root access to your Docker engine. Use it only for the lab.

### 3.2 Create a kubeconfig for Jenkins

This writes a copy outside the repository that points to minikube's address on the Docker network.

```powershell
$ip = minikube ip
(kubectl config view --minify --flatten --context=minikube) -replace 'server: .*', "server: https://${ip}:8443" | Set-Content -Encoding ascii "$HOME\jenkins-kubeconfig"
docker cp "$HOME\jenkins-kubeconfig" jenkins:/tmp/kc
docker exec jenkins kubectl --kubeconfig /tmp/kc get nodes
docker exec jenkins rm /tmp/kc
```

`get nodes` should show `minikube` as `Ready`.

### 3.3 Add credentials

Manage Jenkins → Credentials → System → Global credentials → Add Credentials. The IDs must match exactly.

| ID | Kind | Value |
|---|---|---|
| `dockerhub` | Username with password | Docker Hub username and an access token (Read & Write) |
| `kubeconfig` | Secret file | `jenkins-kubeconfig` from your home folder |
| `api-key` | Secret text | `demo-key-12345` |

### 3.4 Create the job

1. **New Item** → name `k8s-lab` → **Pipeline**.
2. Under Pipeline, choose **Pipeline script from SCM** → **Git**.
3. Repository URL: `https://github.com/VarunSinghBot/k8s-lab-7.git`
4. Branch: `*/main`. Script Path: `Jenkinsfile`.
5. Save, then **Build Now**. Polling starts working after this first run.

Check the deployment:

```bash
kubectl -n cicd get deploy,svc,job,cronjob,pods
helm history cicd -n cicd
kubectl -n cicd port-forward service/cicd-web 8081:80
```

Open http://localhost:8081. The message should read `Jenkins build <number>`.

## 4. Show the automation working

**Automatic deploy:** make any commit and push it. GitHub Actions starts at once and Jenkins within about 2 minutes.

```bash
git commit --allow-empty -m "Trigger pipelines"
git push
```

**Failing test blocks deployment:** in `app/test.js`, change `assert.strictEqual(body.env, 'ci');` to expect `'prod'`, then commit and push. Both pipelines stop at the test stage and the old version keeps running. Change it back and push again.

**Rollback:** the deploy step uses `--rollback-on-failure`, so a failed upgrade returns to the last working release. To roll back by hand (needs two or more successful builds):

```bash
helm rollback cicd -n cicd
helm history cicd -n cicd
```

Screenshots to capture for a report: the green Actions run, the GHCR package, the Jenkins stage view, a failed test run, `helm history` and the app response.

## Troubleshooting

| Problem | Fix |
|---|---|
| `unknown flag: --rollback-on-failure` | You have Helm 3. Upgrade to Helm 4, or use `--atomic` |
| GHCR push `permission_denied` | Package settings → Manage Actions access → give `k8s-lab-7` Write |
| Jenkins cannot reach the cluster | Check `docker network inspect minikube` lists `jenkins`; redo 3.2 and re-upload the file |
| `ImagePullBackOff` after Jenkins deploy | Make the `k8s-lab` repository on Docker Hub public |
| Port 8080 already in use | Stop the earlier lab's port-forward |
| minikube fails to start with an address conflict | `docker stop jenkins`, `minikube start`, `docker start jenkins` |

## Cleanup

```bash
helm uninstall cicd -n cicd
kubectl delete namespace cicd
docker rm -f jenkins
docker volume rm jenkins_home
minikube stop
```
