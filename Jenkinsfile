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
