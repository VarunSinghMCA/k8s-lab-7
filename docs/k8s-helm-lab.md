# Kubernetes Lab: Jobs, CronJobs, ConfigMaps, Secrets and Helm

Windows PowerShell. Run all commands from the `k8s-lab-7` folder.

## 0. Setup

Start Docker Desktop, then:

```powershell
winget install Kubernetes.kubectl
winget install Kubernetes.minikube
winget install Helm.Helm
```

Open a new terminal:

```powershell
minikube start --driver=docker
kubectl get nodes
```

## 1. Docker image

```powershell
minikube image build -t k8s-lab:1.0 ./app
minikube image ls
```

## 2. ConfigMap and Secret

```powershell
kubectl apply -f k8s/configmap.yaml -f k8s/secret.yaml
kubectl describe configmap app-config
kubectl describe secret app-secret
```

A Secret is only base64-encoded by default, not encrypted. Keep real secrets out of Git.

## 3. Deployment

```powershell
kubectl apply -f k8s/deployment.yaml
kubectl rollout status deployment/web
kubectl exec deploy/web -- printenv APP_ENV APP_MESSAGE
kubectl exec deploy/web -- cat /etc/config/APP_MESSAGE
kubectl port-forward service/web 8080:80
```

Open http://localhost:8080. After editing `k8s/configmap.yaml`:

```powershell
kubectl apply -f k8s/configmap.yaml
kubectl rollout restart deployment/web
```

## 4. Job

```powershell
kubectl apply -f k8s/job.yaml
kubectl wait --for=condition=complete job/one-time-job --timeout=90s
kubectl get jobs
kubectl get pods -l job-name=one-time-job
kubectl logs -l job-name=one-time-job
```

To run it again: `kubectl delete job one-time-job`, then apply again.

## 5. CronJob

```powershell
kubectl apply -f k8s/cronjob.yaml
kubectl get cronjob
kubectl get jobs --watch
```

Press Ctrl+C after a run or two. Then run it manually, suspend and resume:

```powershell
kubectl create job manual-run --from=cronjob/scheduled-job
kubectl logs job/manual-run
Set-Content patch.yaml "spec:`n  suspend: true"
kubectl patch cronjob scheduled-job --patch-file patch.yaml
kubectl get cronjob
Set-Content patch.yaml "spec:`n  suspend: false"
kubectl patch cronjob scheduled-job --patch-file patch.yaml
kubectl get cronjob
```

## 6. Helm

```powershell
helm lint ./mychart
helm template demo ./mychart
helm install demo ./mychart --set secret.apiKey=demo-key-12345
helm list
kubectl get deploy,svc,cm,secret,job,cronjob
kubectl logs job/demo-init-job
helm upgrade demo ./mychart --set secret.apiKey=demo-key-12345 --set replicaCount=3 --set config.appMessage=Upgraded
helm history demo
helm rollback demo 1
kubectl get pods
```

## 7. Cleanup

```powershell
helm uninstall demo
kubectl delete job demo-init-job
kubectl delete -f k8s/
kubectl delete job manual-run
minikube stop
```
